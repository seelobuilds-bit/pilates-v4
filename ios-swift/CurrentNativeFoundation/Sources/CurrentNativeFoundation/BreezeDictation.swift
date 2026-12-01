import Foundation
#if canImport(Combine)
import Combine
#endif
#if os(iOS) && canImport(Speech) && canImport(AVFoundation)
import AVFoundation
import Speech

/// Talk to Breeze: the phone turns speech into words, on the phone itself where it can.
@MainActor
final class BreezeDictation: ObservableObject {
    @Published private(set) var transcript = ""
    @Published private(set) var isListening = false
    @Published private(set) var problem: String?

    private let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-GB"))
    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var silenceTimer: Task<Void, Never>?

    var isAvailable: Bool { recognizer != nil }

    func start() {
        guard !isListening else { return }
        problem = nil
        SFSpeechRecognizer.requestAuthorization { status in
            Task { @MainActor in
                guard status == .authorized else {
                    self.show("Allow speech in Settings to talk to Breeze.")
                    return
                }
                AVAudioApplication.requestRecordPermission { allowed in
                    Task { @MainActor in
                        guard allowed else {
                            self.show("Allow the microphone in Settings to talk to Breeze.")
                            return
                        }
                        self.begin()
                    }
                }
            }
        }
    }

    func stop() {
        guard isListening || task != nil else { return }
        silenceTimer?.cancel()
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        request?.endAudio()
        task?.cancel()
        request = nil
        task = nil
        isListening = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func begin() {
        guard let recognizer, recognizer.isAvailable else {
            show("Speaking isn't available right now. Try typing.")
            return
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
            request.addsPunctuation = true
            self.request = request
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak request] buffer, _ in
                request?.append(buffer)
            }
            engine.prepare()
            try engine.start()
            transcript = ""
            isListening = true
            task = recognizer.recognitionTask(with: request) { [weak self] result, error in
                Task { @MainActor in
                    guard let self else { return }
                    if let result {
                        self.transcript = result.bestTranscription.formattedString
                        self.restartSilenceTimer()
                        if result.isFinal { self.stop() }
                    }
                    if error != nil { self.stop() }
                }
            }
            restartSilenceTimer()
        } catch {
            stop()
            show("Speaking isn't available right now. Try typing.")
        }
    }

    /// Stops by itself after a short pause, like the keyboard's own dictation.
    private func restartSilenceTimer() {
        silenceTimer?.cancel()
        silenceTimer = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_200_000_000)
            guard !Task.isCancelled else { return }
            self?.stop()
        }
    }

    private func show(_ message: String) {
        problem = message
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_500_000_000)
            self?.problem = nil
        }
    }
}
#else
@MainActor
final class BreezeDictation: ObservableObject {
    @Published private(set) var transcript = ""
    @Published private(set) var isListening = false
    @Published private(set) var problem: String?
    var isAvailable: Bool { false }
    func start() {}
    func stop() {}
}
#endif

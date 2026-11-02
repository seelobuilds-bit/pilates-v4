#if canImport(SwiftUI)
import AVKit
import Foundation
import SwiftUI

// Vault video folders (26 Oct 2026): members see the studio's folders, watch videos in the app,
// tick them off, and paid videos show a lock for anyone without the Vault subscription. The app
// never links out to buy the subscription: the app stores don't allow that for video content.
// Endpoints: /api/mobile/client-vault/folders, /folders/{id}, /videos/{id}/play and /progress.

public struct VaultFolderSummary: Decodable, Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let slug: String
    public let title: String
    public let description: String?
    public let thumbnailUrl: String?
    public let videoCount: Int
    public let doneCount: Int
    public let lockedCount: Int
    public let freeCount: Int
    public let isLegacyPaidCourse: Bool
}

public struct VaultFoldersResponse: Decodable, Equatable, Sendable {
    public let signedIn: Bool
    public let folders: [VaultFolderSummary]
}

public struct VaultFolderVideo: Decodable, Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    public let description: String?
    public let durationSeconds: Int?
    public let isFree: Bool
    /// "watch", "login" or "locked".
    public let access: String
    public var isDone: Bool
    public var watchedPercent: Int
    public var resumeSeconds: Int
    /// How far normal playback has got; only watching on from here counts.
    public var watchedSeconds: Int?

    public var isLocked: Bool { access == "locked" }
    public var canWatch: Bool { access == "watch" }
}

public struct VaultPlayerSettings: Decodable, Equatable, Sendable {
    public let reportEverySeconds: Int
    public let watchedToEndPercent: Int
}

public struct VaultFolderResponse: Decodable, Equatable, Sendable {
    public var folder: VaultFolderSummary
    public var videos: [VaultFolderVideo]
    public let player: VaultPlayerSettings
}

public struct VaultPlayback: Decodable, Equatable, Sendable {
    /// "file" plays in the app and reports progress; "embed" (YouTube, Vimeo) opens in the browser.
    public let kind: String
    public let url: String
}

private struct VaultPlaybackResponse: Decodable {
    let playback: VaultPlayback
}

public struct VaultProgressResult: Decodable, Equatable, Sendable {
    public let saved: Bool
    public let isDone: Bool?
    public let watchedPercent: Int?
    public let resumeSeconds: Int?
    public let watchedSeconds: Int?
}

public struct VaultFolderClient: Sendable {
    private let baseURL: URL
    private let token: String

    public init(baseURL: URL, token: String) {
        self.baseURL = baseURL
        self.token = token
    }

    public func fetchFolders() async throws -> VaultFoldersResponse {
        try await send(path: "/api/mobile/client-vault/folders", method: "GET")
    }

    public func fetchFolder(id: String) async throws -> VaultFolderResponse {
        try await send(path: "/api/mobile/client-vault/folders/\(id)", method: "GET")
    }

    public func fetchPlayback(videoId: String) async throws -> VaultPlayback {
        let response: VaultPlaybackResponse = try await send(path: "/api/mobile/client-vault/videos/\(videoId)/play", method: "GET")
        return response.playback
    }

    public func reportProgress(videoId: String, position: Double, furthest: Double, duration: Double?) async throws -> VaultProgressResult {
        var body: [String: Double] = ["position": position, "furthest": furthest]
        if let duration { body["duration"] = duration }
        return try await send(path: "/api/mobile/client-vault/videos/\(videoId)/progress", method: "POST", body: try JSONEncoder().encode(body))
    }

    public func setDone(videoId: String, done: Bool) async throws -> VaultProgressResult {
        try await send(path: "/api/mobile/client-vault/videos/\(videoId)/progress", method: "POST", body: try JSONEncoder().encode(["done": done]))
    }

    private func send<T: Decodable>(path: String, method: String, body: Data? = nil) async throws -> T {
        var request = URLRequest(url: baseURL.appending(path: path))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw NativeBootstrapClientError.invalidResponse }
        guard (200 ..< 300).contains(http.statusCode) else {
            if http.statusCode == 401 { throw NativeBootstrapClientError.unauthorized }
            if let payload = try? JSONDecoder().decode([String: String].self, from: data), let message = payload["error"], !message.isEmpty {
                throw NativeBootstrapClientError.message(message)
            }
            throw NativeBootstrapClientError.serverError(http.statusCode)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

private func vaultErrorMessage(_ error: Error) -> String {
    (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
}

@MainActor
public final class ClientVaultFoldersStore: ObservableObject {
    @Published public private(set) var folders: [VaultFolderSummary]?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    private let client: VaultFolderClient

    public init(client: VaultFolderClient) {
        self.client = client
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            folders = try await client.fetchFolders().folders
            errorMessage = nil
        } catch {
            if (error as? URLError)?.code == .cancelled || error is CancellationError { return }
            errorMessage = vaultErrorMessage(error)
        }
    }
}

@MainActor
public final class ClientVaultFolderStore: ObservableObject {
    @Published public private(set) var detail: VaultFolderResponse?
    @Published public private(set) var isLoading = false
    @Published public private(set) var errorMessage: String?
    @Published public var selectedVideoId: String?
    @Published public private(set) var playback: (videoId: String, playback: VaultPlayback)?
    @Published public private(set) var playbackError: String?
    private let client: VaultFolderClient
    private let folderId: String

    public init(client: VaultFolderClient, folderId: String) {
        self.client = client
        self.folderId = folderId
    }

    public var selectedVideo: VaultFolderVideo? {
        detail?.videos.first { $0.id == selectedVideoId }
    }

    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let response = try await client.fetchFolder(id: folderId)
            detail = response
            errorMessage = nil
            if selectedVideoId == nil || !response.videos.contains(where: { $0.id == selectedVideoId }) {
                selectedVideoId = (response.videos.first { $0.canWatch && !$0.isDone } ?? response.videos.first)?.id
            }
            await loadPlaybackIfNeeded()
        } catch {
            if (error as? URLError)?.code == .cancelled || error is CancellationError { return }
            errorMessage = vaultErrorMessage(error)
        }
    }

    public func select(_ video: VaultFolderVideo) async {
        selectedVideoId = video.id
        await loadPlaybackIfNeeded()
    }

    private func loadPlaybackIfNeeded() async {
        guard let video = selectedVideo, video.canWatch, playback?.videoId != video.id else { return }
        playbackError = nil
        do {
            let result = try await client.fetchPlayback(videoId: video.id)
            if selectedVideoId == video.id { playback = (video.id, result) }
        } catch {
            playbackError = vaultErrorMessage(error)
        }
    }

    public func report(videoId: String, position: Double, furthest: Double, duration: Double?) async {
        guard let result = try? await client.reportProgress(videoId: videoId, position: position, furthest: furthest, duration: duration) else { return }
        apply(result, to: videoId)
    }

    public func toggleDone(_ video: VaultFolderVideo) async {
        guard video.canWatch else { return }
        update(videoId: video.id) { $0.isDone.toggle() }
        if let result = try? await client.setDone(videoId: video.id, done: !video.isDone), result.saved {
            apply(result, to: video.id)
        } else {
            update(videoId: video.id) { $0.isDone = video.isDone }
        }
    }

    private func apply(_ result: VaultProgressResult, to videoId: String) {
        guard result.saved else { return }
        update(videoId: videoId) { video in
            if let isDone = result.isDone { video.isDone = isDone }
            if let watchedPercent = result.watchedPercent { video.watchedPercent = watchedPercent }
            if let resumeSeconds = result.resumeSeconds { video.resumeSeconds = resumeSeconds }
            if let watchedSeconds = result.watchedSeconds { video.watchedSeconds = watchedSeconds }
        }
    }

    private func update(videoId: String, _ change: (inout VaultFolderVideo) -> Void) {
        guard var detail, let index = detail.videos.firstIndex(where: { $0.id == videoId }) else { return }
        change(&detail.videos[index])
        let done = detail.videos.filter(\.isDone).count
        detail.folder = VaultFolderSummary(
            id: detail.folder.id,
            slug: detail.folder.slug,
            title: detail.folder.title,
            description: detail.folder.description,
            thumbnailUrl: detail.folder.thumbnailUrl,
            videoCount: detail.folder.videoCount,
            doneCount: done,
            lockedCount: detail.folder.lockedCount,
            freeCount: detail.folder.freeCount,
            isLegacyPaidCourse: detail.folder.isLegacyPaidCourse
        )
        self.detail = detail
    }
}

/// Follows an AVPlayer and works out how far the member got. "Furthest" starts where their earlier
/// watching reached and only moves with normal playback from there, so skipping ahead doesn't count.
@MainActor
final class VaultPlaybackTracker: ObservableObject {
    let player: AVPlayer
    private let reportEverySeconds: Double
    private let onReport: (Double, Double, Double?) -> Void
    private var furthest: Double = 0
    private var lastTime: Double = 0
    private var lastReportAt = Date.distantPast
    private var lastReported: (furthest: Double, position: Double) = (-1, -1)
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    /// While Apple's full-screen player is up, the inline view may report it disappeared; keep playing.
    var isFullScreen = false

    init(url: URL, resumeSeconds: Int, watchedSeconds: Int, reportEverySeconds: Int, onReport: @escaping (Double, Double, Double?) -> Void) {
        player = AVPlayer(url: url)
        furthest = Double(max(watchedSeconds, 0))
        self.reportEverySeconds = Double(max(reportEverySeconds, 5))
        self.onReport = onReport
        if resumeSeconds > 5 {
            player.seek(to: CMTime(seconds: Double(resumeSeconds), preferredTimescale: 600))
            lastTime = Double(resumeSeconds)
        }
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 600), queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.tick(time.seconds) }
        }
        endObserver = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: player.currentItem, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.finish() }
        }
    }

    private var duration: Double? {
        guard let seconds = player.currentItem?.duration.seconds, seconds.isFinite, seconds > 0 else { return nil }
        return seconds
    }

    private func tick(_ now: Double) {
        guard now.isFinite else { return }
        let step = now - lastTime
        if step >= 0, step <= 3, lastTime <= furthest + 3 { furthest = max(furthest, now) }
        let wasPlaying = lastTime != now
        lastTime = now
        if player.rate > 0, Date().timeIntervalSince(lastReportAt) >= reportEverySeconds {
            send()
        } else if player.rate == 0, wasPlaying {
            // Paused since the last tick.
            send()
        }
    }

    private func finish() {
        if let duration, duration - furthest <= 3 { furthest = duration }
        send(force: true)
    }

    func send(force: Bool = false) {
        let position = player.currentTime().seconds.isFinite ? player.currentTime().seconds : 0
        if !force, abs(furthest - lastReported.furthest) < 1, abs(position - lastReported.position) < 2 { return }
        lastReported = (furthest, position)
        lastReportAt = Date()
        onReport(position, furthest, duration)
    }

    func stop() {
        player.pause()
        send()
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        timeObserver = nil
        endObserver = nil
    }
}

private struct VaultVideoPlayerView: View {
    @StateObject private var tracker: VaultPlaybackTracker

    init(url: URL, resumeSeconds: Int, watchedSeconds: Int, reportEverySeconds: Int, onReport: @escaping (Double, Double, Double?) -> Void) {
        _tracker = StateObject(
            wrappedValue: VaultPlaybackTracker(
                url: url,
                resumeSeconds: resumeSeconds,
                watchedSeconds: watchedSeconds,
                reportEverySeconds: reportEverySeconds,
                onReport: onReport
            )
        )
    }

    var body: some View {
        #if os(iOS)
        VaultSystemPlayer(tracker: tracker)
            .onDisappear {
                if !tracker.isFullScreen { tracker.stop() }
            }
        #else
        VideoPlayer(player: tracker.player)
            .onDisappear { tracker.stop() }
        #endif
    }
}

#if os(iOS)

/// Apple's standard player screen. Unlike SwiftUI's VideoPlayer on iPhone it has a full-screen
/// button, and full screen turns sideways with the phone (2 Nov 2026, Tommy asked).
private struct VaultSystemPlayer: UIViewControllerRepresentable {
    let tracker: VaultPlaybackTracker

    func makeCoordinator() -> Coordinator { Coordinator(tracker: tracker) }

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.player = tracker.player
        controller.delegate = context.coordinator
        controller.entersFullScreenWhenPlaybackBegins = false
        controller.exitsFullScreenWhenPlaybackEnds = true
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
        context.coordinator.tracker = tracker
        if controller.player !== tracker.player { controller.player = tracker.player }
    }

    @MainActor
    final class Coordinator: NSObject, @preconcurrency AVPlayerViewControllerDelegate {
        var tracker: VaultPlaybackTracker

        init(tracker: VaultPlaybackTracker) { self.tracker = tracker }

        func playerViewController(_ playerViewController: AVPlayerViewController, willBeginFullScreenPresentationWithAnimationCoordinator coordinator: UIViewControllerTransitionCoordinator) {
            tracker.isFullScreen = true
        }

        func playerViewController(_ playerViewController: AVPlayerViewController, willEndFullScreenPresentationWithAnimationCoordinator coordinator: UIViewControllerTransitionCoordinator) {
            let tracker = tracker
            coordinator.animate(alongsideTransition: nil) { _ in
                MainActor.assumeIsolated { tracker.isFullScreen = false }
            }
        }
    }
}
#endif

struct ClientVaultFoldersLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientVaultFoldersStore
    @State private var selectedFolder: VaultFolderSummary?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography, store: ClientVaultFoldersStore? = nil) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(
            wrappedValue: store ?? ClientVaultFoldersStore(client: VaultFolderClient(baseURL: context.baseURL, token: context.token))
        )
    }

    var body: some View {
        NavigationStack {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 16) {
                    NativeHeroCard(
                        eyebrow: "Vault",
                        title: "Watch at home",
                        summary: "Videos to follow at home. Tick them off as you go.",
                        theme: theme,
                        typography: typography,
                        trailingDetail: nil
                    )
                    if let message = store.errorMessage {
                        Text(message)
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(.red)
                    }
                    if let folders = store.folders {
                        if folders.isEmpty {
                            Text("No videos yet. Check back soon.")
                                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 32)
                        }
                        ForEach(folders) { folder in
                            Button { selectedFolder = folder } label: {
                                VaultFolderCard(folder: folder, theme: theme, typography: typography)
                            }
                            .buttonStyle(.plain)
                        }
                    } else if store.isLoading {
                        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 20)
            }
            .background(Color(studioHex: theme.canvasColorHex))
            .refreshable { await store.load() }
            .navigationDestination(item: $selectedFolder) { folder in
                ClientVaultFolderLiveScreen(context: context, folder: folder, theme: theme, typography: typography)
            }
        }
        .task { if store.folders == nil { await store.load() } }
    }
}

private struct VaultFolderCard: View {
    let folder: VaultFolderSummary
    let theme: StudioTheme
    let typography: StudioTypography

    private var line: String {
        var parts = ["\(folder.videoCount) \(folder.videoCount == 1 ? "video" : "videos")"]
        if folder.doneCount > 0 { parts.append(folder.doneCount == folder.videoCount ? "all done" : "\(folder.doneCount) done") }
        if folder.lockedCount > 0 { parts.append("\(folder.lockedCount) for subscribers") }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ZStack(alignment: .bottomLeading) {
                Rectangle().fill(Color(studioHex: theme.primaryColorHex).opacity(0.85))
                if let thumbnail = folder.thumbnailUrl, let url = URL(string: thumbnail) {
                    AsyncImage(url: url) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Color.clear
                    }
                }
            }
            .frame(height: 140)
            .clipped()

            VStack(alignment: .leading, spacing: 6) {
                Text(folder.title)
                    .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                if let description = folder.description, !description.isEmpty {
                    Text(description)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .lineLimit(2)
                }
                Text(line)
                    .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                if folder.videoCount > 0 {
                    ProgressView(value: Double(folder.doneCount), total: Double(folder.videoCount))
                        .tint(.green)
                }
            }
            .padding(16)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
        .accessibilityElement(children: .combine)
    }
}

struct ClientVaultFolderLiveScreen: View {
    let folder: VaultFolderSummary
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientVaultFolderStore

    init(context: NativeAuthenticatedContext, folder: VaultFolderSummary, theme: StudioTheme, typography: StudioTypography) {
        self.folder = folder
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientVaultFolderStore(client: VaultFolderClient(baseURL: context.baseURL, token: context.token), folderId: folder.id))
    }

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 18) {
                let detail = store.detail
                VStack(alignment: .leading, spacing: 6) {
                    if let description = detail?.folder.description ?? folder.description, !description.isEmpty {
                        Text(description)
                            .font(NativeTypographyResolver.font(for: .body, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                    if let detail {
                        Text("\(detail.folder.doneCount) of \(detail.folder.videoCount) done")
                            .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                }

                if let message = store.errorMessage {
                    Text(message).foregroundStyle(.red)
                }

                if let video = store.selectedVideo, let detail {
                    playerArea(video: video, detail: detail)
                }

                if let videos = detail?.videos {
                    VStack(spacing: 10) {
                        ForEach(videos) { video in
                            VaultVideoRow(
                                video: video,
                                isSelected: video.id == store.selectedVideoId,
                                theme: theme,
                                typography: typography,
                                onSelect: { Task { await store.select(video) } },
                                onToggleDone: { Task { await store.toggleDone(video) } }
                            )
                        }
                    }
                } else if store.isLoading {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 20)
        }
        .background(Color(studioHex: theme.canvasColorHex))
        .refreshable { await store.load() }
        .navigationTitle(folder.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.detail == nil { await store.load() } }
    }

    @ViewBuilder
    private func playerArea(video: VaultFolderVideo, detail: VaultFolderResponse) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.black)
                if video.isLocked {
                    VStack(spacing: 8) {
                        Image(systemName: "lock.fill").font(.title2)
                        Text("Part of the Vault subscription")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        Text("This video is for Vault subscribers.")
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .opacity(0.75)
                    }
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .padding(20)
                } else if let current = store.playback, current.videoId == video.id {
                    if current.playback.kind == "file", let url = URL(string: current.playback.url) {
                        VaultVideoPlayerView(
                            url: url,
                            resumeSeconds: video.resumeSeconds,
                            watchedSeconds: video.watchedSeconds ?? 0,
                            reportEverySeconds: detail.player.reportEverySeconds,
                            onReport: { position, furthest, duration in
                                Task { await store.report(videoId: video.id, position: position, furthest: furthest, duration: duration) }
                            }
                        )
                        .id(current.playback.url)
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    } else if let url = URL(string: current.playback.url) {
                        Link(destination: url) {
                            Label("Open video", systemImage: "play.circle.fill")
                                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                .foregroundStyle(.white)
                        }
                    }
                } else if let error = store.playbackError {
                    Text(error).foregroundStyle(.white).padding(20)
                } else {
                    ProgressView().tint(.white)
                }
            }
            .aspectRatio(16 / 9, contentMode: .fit)

            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(video.title)
                        .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text(VaultVideoRow.subtitle(for: video))
                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                Spacer(minLength: 0)
                if video.canWatch {
                    Button {
                        Task { await store.toggleDone(video) }
                    } label: {
                        Text(video.isDone ? "Done ✓" : "Mark as done")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .padding(.horizontal, 14)
                            .padding(.vertical, 9)
                            .background(video.isDone ? Color.green.opacity(0.15) : Color(studioHex: theme.primaryColorHex))
                            .foregroundStyle(video.isDone ? Color.green : Color.white)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            if let description = video.description, !description.isEmpty {
                Text(description)
                    .font(NativeTypographyResolver.font(for: .body, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
        }
    }
}

private struct VaultVideoRow: View {
    let video: VaultFolderVideo
    let isSelected: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let onSelect: () -> Void
    let onToggleDone: () -> Void

    static func subtitle(for video: VaultFolderVideo) -> String {
        var parts: [String] = []
        if let seconds = video.durationSeconds, seconds > 0 { parts.append("\(max(1, Int((Double(seconds) / 60).rounded()))) min") }
        if video.isDone { parts.append("Watched") } else if video.watchedPercent > 0 { parts.append("\(video.watchedPercent)% watched") }
        if parts.isEmpty { parts.append(video.isFree ? "Free" : "Subscribers") }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        HStack(spacing: 12) {
            Button(action: onToggleDone) {
                ZStack {
                    Circle()
                        .strokeBorder(video.isDone ? Color.green : Color(studioHex: theme.subtleColorHex), lineWidth: 2)
                        .background(Circle().fill(video.isDone ? Color.green : Color.clear))
                    if video.isLocked {
                        Image(systemName: "lock.fill").font(.caption).foregroundStyle(Color(studioHex: theme.textMutedHex))
                    } else if video.isDone {
                        Image(systemName: "checkmark").font(.caption.bold()).foregroundStyle(.white)
                    }
                }
                .frame(width: 30, height: 30)
            }
            .buttonStyle(.plain)
            .disabled(!video.canWatch)
            .accessibilityLabel(video.isLocked ? "\(video.title), locked" : video.isDone ? "Mark \(video.title) as not done" : "Mark \(video.title) as done")

            Button(action: onSelect) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(video.title)
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(Color(studioHex: video.isLocked ? theme.textMutedHex : theme.textPrimaryHex))
                            .multilineTextAlignment(.leading)
                        Text(Self.subtitle(for: video))
                            .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                    Spacer(minLength: 0)
                    Text(video.isFree ? "Free" : "Subscribers")
                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(video.isFree ? Color.green.opacity(0.12) : Color.orange.opacity(0.15))
                        .foregroundStyle(video.isFree ? Color.green : Color.orange)
                        .clipShape(Capsule())
                }
            }
            .buttonStyle(.plain)
        }
        .padding(12)
        .background(Color(studioHex: theme.surfaceColorHex))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(isSelected ? Color(studioHex: theme.textPrimaryHex) : Color.clear, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}
#endif

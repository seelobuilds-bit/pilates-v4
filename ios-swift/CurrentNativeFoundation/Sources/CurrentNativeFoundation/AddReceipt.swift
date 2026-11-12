import Foundation
import ImageIO
import UniformTypeIdentifiers

// "Add a receipt" for studio owners: a photo of a receipt is read and filed in Accounting exactly as
// on the website's Accounting page. Three calls (NativeFeatureClient):
//   1. POST /api/mobile/accountancy/receipts/upload { fileName, contentType, size } -> { signedUploadUrl, path, mimeType }
//   2. PUT the JPEG straight to private storage with that signed link
//   3. POST /api/mobile/accountancy/receipts { path, originalFileName } -> 201 { receipt }
// GET /api/mobile/accountancy/status -> { enabled } decides whether Profile shows the entry.

// MARK: - Replies (tolerant: missing fields are nil, unknown ones are ignored)

public struct MobileAccountancyStatus: Decodable, Equatable, Sendable {
    public let enabled: Bool

    public init(enabled: Bool) {
        self.enabled = enabled
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        enabled = (try? container.decodeIfPresent(Bool.self, forKey: .enabled)) == true
    }

    private enum CodingKeys: String, CodingKey { case enabled }
}

public struct MobileReceiptUploadLink: Decodable, Equatable, Sendable {
    public let signedUploadUrl: String
    public let path: String
    public let mimeType: String?
}

/// The fields of a filed receipt the app uses; the server sends more.
public struct MobileFiledReceipt: Decodable, Equatable, Sendable {
    public let id: String?
    public let fileName: String?
    public let folderMonth: String?
    public let supplier: String?
    public let totalMinor: Int?
    public let currency: String?
    public let readStatus: String?
    public let readSource: String?
    public let needsCheck: Bool?
    public let checkReasons: [String]?

    public init(
        id: String? = nil,
        fileName: String? = nil,
        folderMonth: String? = nil,
        supplier: String? = nil,
        totalMinor: Int? = nil,
        currency: String? = nil,
        readStatus: String? = nil,
        readSource: String? = nil,
        needsCheck: Bool? = nil,
        checkReasons: [String]? = nil
    ) {
        self.id = id
        self.fileName = fileName
        self.folderMonth = folderMonth
        self.supplier = supplier
        self.totalMinor = totalMinor
        self.currency = currency
        self.readStatus = readStatus
        self.readSource = readSource
        self.needsCheck = needsCheck
        self.checkReasons = checkReasons
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try? container.decodeIfPresent(String.self, forKey: .id)
        fileName = try? container.decodeIfPresent(String.self, forKey: .fileName)
        folderMonth = try? container.decodeIfPresent(String.self, forKey: .folderMonth)
        supplier = try? container.decodeIfPresent(String.self, forKey: .supplier)
        totalMinor = try? container.decodeIfPresent(Int.self, forKey: .totalMinor)
        currency = try? container.decodeIfPresent(String.self, forKey: .currency)
        readStatus = try? container.decodeIfPresent(String.self, forKey: .readStatus)
        readSource = try? container.decodeIfPresent(String.self, forKey: .readSource)
        needsCheck = try? container.decodeIfPresent(Bool.self, forKey: .needsCheck)
        checkReasons = try? container.decodeIfPresent([String].self, forKey: .checkReasons)
    }

    private enum CodingKeys: String, CodingKey {
        case id, fileName, folderMonth, supplier, totalMinor, currency, readStatus, readSource, needsCheck, checkReasons
    }
}

public struct MobileReceiptRegistration: Decodable, Equatable, Sendable {
    public let receipt: MobileFiledReceipt
}

struct ReceiptUploadRequest: Encodable {
    let fileName: String
    let contentType: String
    let size: Int
}

struct ReceiptRegisterRequest: Encodable {
    let path: String
    let originalFileName: String
}

// MARK: - The photo and the rules

/// One JPEG ready to send.
public struct ReceiptPhotoUpload: Equatable, Sendable {
    public let data: Data
    public let fileName: String
    public let mimeType: String

    public init(data: Data, fileName: String = "receipt.jpg", mimeType: String = "image/jpeg") {
        self.data = data
        self.fileName = fileName
        self.mimeType = mimeType
    }
}

public enum ReceiptUploadStage: Sendable, Equatable {
    case uploading
    case reading
}

public enum ReceiptWords {
    public static let notRead = "Saved. We couldn't read it, so check it on the website."
    public static let tooBig = "This photo is bigger than 10 MB. Please try another."
    public static let cantOpen = "We couldn't open that photo. Please try another."
    public static let connectionDropped = "The upload stopped because the internet connection dropped. Please try again."
    public static let somethingWentWrong = "Something went wrong. Please try again."
    public static let signInAgain = "Please sign out and sign in again, then try again."
    public static let uploadFailed = "The upload failed. Please try again."
    public static let readingNotFinished = "We couldn't finish reading that receipt. Check Accounting on the website before trying again, in case it was saved."
}

/// The reading step failed or timed out: the receipt may have been saved, so it is never sent again.
public struct ReceiptReadingNotFinished: Error, LocalizedError, Equatable {
    public init() {}
    public var errorDescription: String? { ReceiptWords.readingNotFinished }
}

/// Storage refused a retry of the PUT: start again with a fresh upload link.
struct ReceiptUploadNeedsFreshLink: Error {}

public enum ReceiptUploadRules {
    /// The website's limit (RECEIPT_MAX_BYTES).
    public static let maxBytes = 10 * 1024 * 1024
    /// Photos the reader looks at directly (the server's RECEIPT_AI_IMAGE_MAX_BYTES); the app keeps under it.
    public static let readableBytes = Int(3.7 * 1024 * 1024)
    /// Longest side of the JPEG the app sends; small enough to read quickly, sharp enough for small print.
    public static let longestEdges = [2400, 1800, 1400]
    /// One register request, never resent (the server note: 70 seconds).
    public static let registerTimeout: TimeInterval = 70

    public static func problem(forSize size: Int) -> String? {
        if size <= 0 { return ReceiptWords.cantOpen }
        if size > maxBytes { return ReceiptWords.tooBig }
        return nil
    }

    /// The PUT to storage, as the website sends it (never overwrite).
    public static func storageHeaders(mimeType: String) -> [(String, String)] {
        [("Content-Type", mimeType), ("Cache-Control", "max-age=3600"), ("x-upsert", "false")]
    }

    static func isConnectionLoss(_ error: URLError) -> Bool {
        [.networkConnectionLost, .notConnectedToInternet, .timedOut, .cannotConnectToHost].contains(error.code)
    }
}

// MARK: - The result line

public enum ReceiptResultText {
    private static let months = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    ]

    /// "2026-11" -> "November 2026".
    public static func monthLabel(_ month: String) -> String {
        let parts = month.split(separator: "-")
        guard parts.count == 2, parts[0].count == 4, let year = Int(parts[0]), let number = Int(parts[1]), (1 ... 12).contains(number) else {
            return month
        }
        return "\(months[number - 1]) \(year)"
    }

    /// "€23.40" from 2340 cents; whole amounts for currencies without cents.
    public static func money(minor: Int, currency: String) -> String {
        let formatter = NumberFormatter()
        formatter.locale = Locale(identifier: "en_IE")
        formatter.numberStyle = .currency
        formatter.currencyCode = currency.uppercased()
        let digits = formatter.maximumFractionDigits
        var divisor = 1.0
        for _ in 0 ..< digits { divisor *= 10 }
        return formatter.string(from: NSNumber(value: Double(minor) / divisor)) ?? "\(currency.uppercased()) \(minor)"
    }

    /// Nothing was read off the receipt: reading failed, or no shop and no total came back from the
    /// reader (a date taken from the photo or the upload day alone doesn't count as read).
    public static func isUnread(_ receipt: MobileFiledReceipt) -> Bool {
        if receipt.readStatus == "FAILED" || receipt.readStatus == "PENDING" { return true }
        let supplier = receipt.supplier?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return receipt.readSource != "ai" && supplier.isEmpty && receipt.totalMinor == nil
    }

    /// "Filed under November 2026: Tesco, €23.40", built only from what the server sent back.
    public static func summary(for receipt: MobileFiledReceipt) -> String {
        if isUnread(receipt) { return ReceiptWords.notRead }
        var details: [String] = []
        if let supplier = receipt.supplier?.trimmingCharacters(in: .whitespacesAndNewlines), !supplier.isEmpty {
            details.append(supplier)
        }
        if let total = receipt.totalMinor, let currency = receipt.currency, !currency.isEmpty {
            details.append(money(minor: total, currency: currency))
        }
        let filed = receipt.folderMonth.map { "Filed under \(monthLabel($0))" } ?? "Filed in Accounting"
        return details.isEmpty ? filed : "\(filed): \(details.joined(separator: ", "))"
    }

    /// What to look at on the website, or nil when nothing needs a look.
    public static func checkNote(for receipt: MobileFiledReceipt) -> String? {
        guard !isUnread(receipt), receipt.needsCheck == true else { return nil }
        let reasons = (receipt.checkReasons ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        return reasons.isEmpty ? "Please check the details on the website." : "\(reasons.joined(separator: " ")) You can change it on the website."
    }
}

// MARK: - Making the JPEG

/// Any photo (JPEG, HEIC, PNG…) -> a JPEG the reader can look at directly: longest side 2400 px or
/// less, under 3.7 MB, turned the right way up. Keeps the date the photo was taken (the server uses
/// it when the receipt's own date can't be read). Location is not in the upload: only the EXIF
/// dictionary is copied, never the GPS dictionary, and the thumbnail itself carries no metadata.
public enum ReceiptJPEG {
    public static func make(from imageData: Data) -> Data? {
        guard let source = CGImageSourceCreateWithData(imageData as CFData, nil), CGImageSourceGetCount(source) > 0 else { return nil }
        let exif = (CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])?[kCGImagePropertyExifDictionary]
        for edge in ReceiptUploadRules.longestEdges {
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: edge,
                kCGImageSourceShouldCacheImmediately: true,
            ]
            guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
            for quality in [0.8, 0.65, 0.5] {
                if let jpeg = encode(image, quality: quality, exif: exif), jpeg.count <= ReceiptUploadRules.readableBytes {
                    return jpeg
                }
            }
        }
        return nil
    }

    static func encode(_ image: CGImage, quality: Double, exif: Any?) -> Data? {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        var properties: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
        if let exif { properties[kCGImagePropertyExifDictionary] = exif }
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return output as Data
    }
}

// MARK: - Screens (iPhone only: the camera and photo picker)

#if os(iOS) && canImport(SwiftUI)
import AVFoundation
import PhotosUI
import SwiftUI
import UIKit

/// The owner's Profile row. The caller shows it only when the status check said enabled.
struct AddReceiptProfileEntry: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @State private var showingScreen = false

    var body: some View {
        NativeSection(title: "Accounting", theme: theme) {
            Button {
                showingScreen = true
            } label: {
                HStack(alignment: .center, spacing: 14) {
                    Image(systemName: "doc.text.viewfinder")
                        .font(.title3)
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .frame(width: 42, height: 42)
                        .background(Color(studioHex: theme.primaryColorHex).opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Add a receipt")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        Text("Take or choose a photo. We'll read it and file it in Accounting.")
                            .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Add a receipt")
            .accessibilityIdentifier("profile.add-receipt")
        }
        .sheet(isPresented: $showingScreen) {
            AddReceiptSheet(context: context, theme: theme, typography: typography)
        }
    }
}

private enum AddReceiptStep: Equatable {
    case pick
    case uploading
    case reading
    case done(MobileFiledReceipt)
    /// `canRetry`: nothing was filed, so sending the same photo again is safe.
    case failed(String, canRetry: Bool)
}

/// Take a photo / Choose a photo, progress, then what was filed and "Add another".
struct AddReceiptSheet: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @State private var step: AddReceiptStep = .pick
    @State private var photo: ReceiptPhotoUpload?
    @State private var pickerItem: PhotosPickerItem?
    @State private var showingCamera = false
    @State private var cameraMessage: String?
    @Environment(\.dismiss) private var dismiss

    private var working: Bool { step == .uploading || step == .reading }

    var body: some View {
        NavigationStack {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 16) {
                    content
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
                .padding(20)
            }
            .background(Color(studioHex: theme.canvasColorHex))
            .navigationTitle("Add a receipt")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .disabled(working)
                }
            }
        }
        .tint(Color(studioHex: theme.primaryColorHex))
        .interactiveDismissDisabled(working)
        .fullScreenCover(isPresented: $showingCamera) {
            ReceiptCameraPicker { image in
                showingCamera = false
                if let image { Task { await prepareAndSend(cameraImage: image) } }
            }
            .ignoresSafeArea()
        }
        .onChange(of: pickerItem) { _, item in
            guard let item else { return }
            pickerItem = nil
            Task { await prepareAndSend(pickerItem: item) }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch step {
        case .pick:
            Text("Take a photo of a receipt or choose one. We'll read it and file it under the right month in Accounting.")
                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                .fixedSize(horizontal: false, vertical: true)
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { openCamera() } label: { primaryLabel("Take a photo", systemImage: "camera") }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("add-receipt.camera")
            }
            let chooseLabel = secondaryLabel("Choose a photo", systemImage: "photo.on.rectangle")
            PhotosPicker(selection: $pickerItem, matching: .images, photoLibrary: .shared()) {
                chooseLabel
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("add-receipt.library")
            if let cameraMessage {
                VStack(alignment: .leading, spacing: 8) {
                    Text(cameraMessage)
                        .font(.callout)
                        .foregroundStyle(.red)
                        .fixedSize(horizontal: false, vertical: true)
                    if let settings = URL(string: UIApplication.openSettingsURLString) {
                        Link("Open Settings", destination: settings)
                    }
                }
            }
        case .uploading, .reading:
            HStack(alignment: .center, spacing: 14) {
                ProgressView()
                VStack(alignment: .leading, spacing: 4) {
                    Text(step == .uploading ? "Uploading…" : "Reading your receipt…")
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    if step == .reading {
                        Text("This can take up to 20 seconds.")
                            .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                }
            }
            .padding(.vertical, 8)
            .accessibilityElement(children: .combine)
        case .done(let receipt):
            HStack(alignment: .top, spacing: 10) {
                // A tick only when something was read off it; otherwise it is saved but needs a look.
                let unread = ReceiptResultText.isUnread(receipt)
                Image(systemName: unread ? "exclamationmark.circle.fill" : "checkmark.circle.fill")
                    .font(.title3)
                    .foregroundStyle(unread ? Color.orange : Color.green)
                Text(ReceiptResultText.summary(for: receipt))
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("add-receipt.summary")
            }
            if let note = ReceiptResultText.checkNote(for: receipt) {
                Text(note)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button { startAgain() } label: { primaryLabel("Add another", systemImage: "plus") }
                .buttonStyle(.plain)
                .accessibilityIdentifier("add-receipt.another")
        case .failed(let message, let canRetry):
            Text(message)
                .font(.callout)
                .foregroundStyle(.red)
                .fixedSize(horizontal: false, vertical: true)
            if canRetry, photo != nil {
                Button { Task { await send() } } label: { primaryLabel("Try again", systemImage: "arrow.clockwise") }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("add-receipt.retry")
                Button { startAgain() } label: { secondaryLabel("Use a different photo", systemImage: "photo") }
                    .buttonStyle(.plain)
            } else {
                Button { startAgain() } label: { primaryLabel("Start again with a photo", systemImage: "camera") }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("add-receipt.start-again")
            }
        }
    }

    private func primaryLabel(_ title: String, systemImage: String) -> ReceiptButtonLabel {
        ReceiptButtonLabel(title: title, systemImage: systemImage, filled: true, theme: theme, typography: typography)
    }

    private func secondaryLabel(_ title: String, systemImage: String) -> ReceiptButtonLabel {
        ReceiptButtonLabel(title: title, systemImage: systemImage, filled: false, theme: theme, typography: typography)
    }

    @MainActor private func startAgain() {
        photo = nil
        cameraMessage = nil
        step = .pick
    }

    @MainActor private func openCamera() {
        cameraMessage = nil
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .denied, .restricted:
            cameraMessage = "The camera is turned off for this app. You can turn it on in Settings, or choose a photo instead."
        case .notDetermined:
            Task {
                let granted = await AVCaptureDevice.requestAccess(for: .video)
                await MainActor.run {
                    if granted {
                        showingCamera = true
                    } else {
                        cameraMessage = "The camera is turned off for this app. You can turn it on in Settings, or choose a photo instead."
                    }
                }
            }
        default:
            showingCamera = true
        }
    }

    @MainActor private func prepareAndSend(cameraImage: UIImage) async {
        step = .uploading
        let original = cameraImage.jpegData(compressionQuality: 0.95)
        await prepare(original)
    }

    @MainActor private func prepareAndSend(pickerItem: PhotosPickerItem) async {
        step = .uploading
        let original = try? await pickerItem.loadTransferable(type: Data.self)
        await prepare(original)
    }

    /// Turn the photo into a JPEG off the main thread, then send it.
    @MainActor private func prepare(_ original: Data?) async {
        guard let original else {
            step = .failed(ReceiptWords.cantOpen, canRetry: false)
            return
        }
        let jpeg = await Task.detached(priority: .userInitiated) { ReceiptJPEG.make(from: original) }.value
        guard let jpeg else {
            step = .failed(ReceiptWords.cantOpen, canRetry: false)
            return
        }
        photo = ReceiptPhotoUpload(data: jpeg, fileName: "receipt.jpg", mimeType: "image/jpeg")
        await send()
    }

    /// Upload with a fresh link and file it. Only a failure before reading offers "Try again" (nothing
    /// was filed); a failure while reading never resends, in case the receipt was saved.
    @MainActor private func send() async {
        guard let photo else { return }
        step = .uploading
        do {
            let receipt = try await NativeFeatureClient().addReceipt(
                baseURL: context.baseURL,
                bearerToken: context.token,
                photo: photo,
                onStage: { stage in
                    await MainActor.run { step = stage == .uploading ? .uploading : .reading }
                }
            )
            step = .done(receipt)
        } catch is ReceiptReadingNotFinished {
            step = .failed(ReceiptWords.readingNotFinished, canRetry: false)
        } catch NativeBootstrapClientError.unauthorized {
            step = .failed(ReceiptWords.signInAgain, canRetry: false)
        } catch NativeBootstrapClientError.message(let message) {
            step = .failed(message, canRetry: true)
        } catch let error as URLError where ReceiptUploadRules.isConnectionLoss(error) {
            step = .failed(ReceiptWords.connectionDropped, canRetry: true)
        } catch {
            step = .failed(ReceiptWords.somethingWentWrong, canRetry: true)
        }
    }
}

/// A full-width button face: filled in the studio colour, or outlined.
private struct ReceiptButtonLabel: View {
    let title: String
    let systemImage: String
    let filled: Bool
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        Label(title, systemImage: systemImage)
            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
            .foregroundStyle(filled ? Color.white : Color(studioHex: theme.primaryColorHex))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 15)
            .background(Color(studioHex: filled ? theme.primaryColorHex : theme.surfaceColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .stroke(Color(studioHex: theme.primaryColorHex).opacity(filled ? 0 : 0.4), lineWidth: 1)
            }
    }
}

/// The system camera, photos only.
private struct ReceiptCameraPicker: UIViewControllerRepresentable {
    let onFinish: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraCaptureMode = .photo
        picker.mediaTypes = [UTType.image.identifier]
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onFinish: (UIImage?) -> Void

        init(onFinish: @escaping (UIImage?) -> Void) {
            self.onFinish = onFinish
        }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onFinish(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onFinish(nil)
        }
    }
}
#endif

import Foundation
#if canImport(Combine)
import Combine
#endif
#if canImport(SwiftUI)
import SwiftUI
#endif
#if os(iOS)
import UIKit
import UserNotifications
#endif

// Push notifications for the iPhone apps (November 2026). Mirrors the Android app
// (mobile/src/lib/push.ts, push-routing.ts and the push parts of auth-context.tsx):
// ask once after someone is signed in, register this phone with the website, unregister it
// before sign-out, and open the right tab when a notification is tapped.
//
// Server contract: POST /api/mobile/push/register and /api/mobile/push/unregister with the
// session's bearer token. The phone's Apple token travels in `expoPushToken` (historical name)
// as `apns:<sandbox|production>:<bundle id>:<device token as lowercase hex>`.

// MARK: - Pure helpers (no UIKit)

/// Which Apple push service the token belongs to. Builds run from Xcode (Debug) use the sandbox;
/// App Store and TestFlight builds use production.
public enum NativePushEnvironment: String, Sendable, Equatable {
    case sandbox
    case production
}

public enum NativePushToken {
    /// The phone's push token as lowercase hex, two characters per byte.
    public static func hex(_ deviceToken: Data) -> String {
        let digits = Array("0123456789abcdef")
        var result = ""
        result.reserveCapacity(deviceToken.count * 2)
        for byte in deviceToken {
            result.append(digits[Int(byte >> 4)])
            result.append(digits[Int(byte & 0x0F)])
        }
        return result
    }

    /// `apns:<environment>:<bundle id>:<hex>`, or nil when a part is missing.
    public static func serverToken(deviceToken: Data, environment: NativePushEnvironment, bundleIdentifier: String?) -> String? {
        guard !deviceToken.isEmpty else { return nil }
        let bundle = bundleIdentifier?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !bundle.isEmpty else { return nil }
        return "apns:\(environment.rawValue):\(bundle):\(hex(deviceToken))"
    }
}

/// What the app tells the website about this phone.
public struct NativePushDeviceInfo: Equatable, Sendable {
    public let deviceId: String
    public let appVersion: String
    public let buildNumber: String

    public init(deviceId: String, appVersion: String, buildNumber: String) {
        self.deviceId = deviceId
        self.appVersion = appVersion
        self.buildNumber = buildNumber
    }

    /// This phone and this build. The device id is the vendor id (empty when the phone has none yet).
    @MainActor
    public static func current(bundle: Bundle = .main) -> NativePushDeviceInfo {
        let info = bundle.infoDictionary ?? [:]
#if os(iOS)
        let deviceId = UIDevice.current.identifierForVendor?.uuidString ?? ""
#else
        let deviceId = ""
#endif
        return NativePushDeviceInfo(
            deviceId: deviceId,
            appVersion: info["CFBundleShortVersionString"] as? String ?? "",
            buildNumber: info["CFBundleVersion"] as? String ?? ""
        )
    }
}

/// Body of `POST /api/mobile/push/register`.
public struct NativePushRegisterBody: Encodable, Equatable, Sendable {
    public let expoPushToken: String
    public let platform: String
    public let deviceId: String
    public let appVersion: String
    public let buildNumber: String

    public init(pushToken: String, device: NativePushDeviceInfo) {
        self.expoPushToken = pushToken
        self.platform = "ios"
        self.deviceId = device.deviceId
        self.appVersion = device.appVersion
        self.buildNumber = device.buildNumber
    }
}

/// Body of `POST /api/mobile/push/unregister`.
public struct NativePushUnregisterBody: Encodable, Equatable, Sendable {
    public let expoPushToken: String

    public init(pushToken: String) {
        self.expoPushToken = pushToken
    }
}

/// Which tab a tapped notification opens.
public enum NativePushRouting {
    public static let inboxMessage = "mobile_inbox_message"
    public static let bookingTypes: Set<String> = [
        "mobile_booking_created",
        "mobile_booking_reactivated",
        "mobile_booking_cancelled",
        "studio_announcement"
    ]

    /// Inbox messages open the Inbox (when this person has one). Booking news and studio
    /// announcements open a member's Bookings tab, or the first tab for staff. Anything else
    /// (including the test notification) leaves the app where it is.
    public static func tab(forType rawType: String?, role: AppRole, tabs: [RootTab]) -> RootTab? {
        let type = (rawType ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if type == inboxMessage {
            return tabs.contains(.inbox) ? .inbox : nil
        }
        if bookingTypes.contains(type) {
            if role == .client, tabs.contains(.bookings) {
                return .bookings
            }
            return tabs.first
        }
        return nil
    }

    /// The `type` key of a notification's payload.
    public static func type(fromPayload payload: [AnyHashable: Any]) -> String? {
        payload["type"] as? String
    }
}

/// The signed-in state the registrar cares about.
public struct NativePushSessionState: Equatable, Sendable {
    public let baseURL: URL
    public let token: String?
    public let isSignedIn: Bool
    public let isViewingAs: Bool

    public init(baseURL: URL, token: String?, isSignedIn: Bool, isViewingAs: Bool) {
        self.baseURL = baseURL
        self.token = token
        self.isSignedIn = isSignedIn
        self.isViewingAs = isViewingAs
    }

    /// The login to register this phone with: a real signed-in session, never an owner's
    /// "Switch view" login (the website ignores those, and the phone stays with the owner).
    public var registrableToken: String? {
        guard isSignedIn, !isViewingAs, let token, !token.isEmpty else { return nil }
        return token
    }
}

// MARK: - Seams for the phone and the website

public enum NativePushAuthorization: Sendable, Equatable {
    case notDetermined
    case allowed
    case denied
}

/// The phone's notification permission and Apple registration.
@MainActor
public protocol NativePushSystem: AnyObject {
    func authorization() async -> NativePushAuthorization
    /// Shows the system question. Returns whether the person allowed notifications.
    func requestAuthorization() async -> Bool
    func registerForRemoteNotifications()
}

public protocol NativePushClientProtocol: Sendable {
    func register(baseURL: URL, sessionToken: String, body: NativePushRegisterBody) async throws
    func unregister(baseURL: URL, sessionToken: String, body: NativePushUnregisterBody) async throws
}

public struct NativePushClient: NativePushClientProtocol {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func register(baseURL: URL, sessionToken: String, body: NativePushRegisterBody) async throws {
        try await post(baseURL.appending(path: "/api/mobile/push/register"), sessionToken: sessionToken, body: body)
    }

    public func unregister(baseURL: URL, sessionToken: String, body: NativePushUnregisterBody) async throws {
        try await post(baseURL.appending(path: "/api/mobile/push/unregister"), sessionToken: sessionToken, body: body)
    }

    private func post<Body: Encodable>(_ url: URL, sessionToken: String, body: Body) async throws {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(sessionToken)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONEncoder().encode(body)
        let (_, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
    }
}

// MARK: - Registrar

/// A tapped notification waiting for the signed-in app to open its tab.
public struct NativePushOpenRequest: Equatable, Identifiable, Sendable {
    public let id = UUID()
    public let type: String?
}

/// Owns everything about push for one app run. Network failures are swallowed: the next launch
/// (or the next sign-in) tries again. Tokens are never written to the log.
@MainActor
public final class NativePushRegistrar: ObservableObject {
    /// The one the app delegate and the app's host view share.
    public static let shared = NativePushRegistrar()

    /// A tapped notification for the app shell to route (consumed by SwiftUIAppShell).
    @Published public private(set) var openRequest: NativePushOpenRequest?

    public var environment: NativePushEnvironment
    private let bundleIdentifier: String?
    private let client: NativePushClientProtocol
    private var system: NativePushSystem?
    private let deviceInfo: @MainActor () -> NativePushDeviceInfo

    /// The signed-in login the phone belongs to (never a "Switch view" login).
    private var session: (baseURL: URL, token: String)?
    private var deviceToken: Data?
    /// "<session token>|<push token>" the website last accepted.
    private var registeredSignature: String?
    private var didAskSystem = false
    private var work: [Task<Void, Never>] = []
    private var pendingUnregister: Task<Void, Never>?

    public init(
        environment: NativePushEnvironment = .production,
        bundleIdentifier: String? = Bundle.main.bundleIdentifier,
        client: NativePushClientProtocol = NativePushClient(),
        system: NativePushSystem? = nil,
        deviceInfo: (@MainActor () -> NativePushDeviceInfo)? = nil
    ) {
        self.environment = environment
        self.bundleIdentifier = bundleIdentifier
        self.client = client
        self.deviceInfo = deviceInfo ?? { NativePushDeviceInfo.current() }
#if os(iOS)
        self.system = system ?? NativeSystemPush()
#else
        self.system = system
#endif
    }

    /// The Apple token in the form the website stores, once the phone has one.
    var serverPushToken: String? {
        deviceToken.flatMap {
            NativePushToken.serverToken(deviceToken: $0, environment: environment, bundleIdentifier: bundleIdentifier)
        }
    }

    // MARK: Session

    /// Called whenever the signed-in state changes (and once at launch). A real sign-in or a
    /// restored session asks for permission (only if never asked) and registers this phone.
    /// An owner's "Switch view" is ignored: the phone stays registered to the owner.
    public func sessionChanged(_ state: NativePushSessionState) {
        if state.isViewingAs { return }
        guard let token = state.registrableToken else {
            session = nil
            return
        }
        session = (state.baseURL, token)
        askSystemIfNeeded()
        registerWithServerIfNeeded()
    }

    /// Call just before sign-out, while the session token still works. Never waits and never
    /// fails the sign-out.
    public func willEndSession() {
        openRequest = nil
        defer {
            session = nil
            registeredSignature = nil
        }
        guard let session, let pushToken = serverPushToken else { return }
        let client = self.client
        let body = NativePushUnregisterBody(pushToken: pushToken)
        let previous = pendingUnregister
        pendingUnregister = Task {
            await previous?.value
            try? await client.unregister(baseURL: session.baseURL, sessionToken: session.token, body: body)
        }
    }

    // MARK: Apple registration

    public func didRegister(deviceToken: Data) {
        self.deviceToken = deviceToken
        registerWithServerIfNeeded()
    }

    public func didFailToRegister() {
        // Nothing to do: simulators and phones without a push profile land here. Retried next launch.
    }

    private func askSystemIfNeeded() {
        guard !didAskSystem, let system else { return }
        didAskSystem = true
        track(Task {
            let status = await system.authorization()
            // Only ever asks when the person has never answered; "Don't Allow" is respected.
            let allowed = status == .notDetermined
                ? await system.requestAuthorization()
                : status == .allowed
            guard allowed else { return }
            // Apple's token arrives in the app delegate, then didRegister(deviceToken:).
            system.registerForRemoteNotifications()
        })
    }

    // MARK: Website registration

    private func registerWithServerIfNeeded() {
        guard let session, let pushToken = serverPushToken else { return }
        let signature = "\(session.token)|\(pushToken)"
        guard registeredSignature != signature else { return }
        registeredSignature = signature
        let client = self.client
        let body = NativePushRegisterBody(pushToken: pushToken, device: deviceInfo())
        let unregister = pendingUnregister
        track(Task { [weak self] in
            // A sign-out's unregister must land first, or it could switch this new sign-in off.
            await unregister?.value
            do {
                try await client.register(baseURL: session.baseURL, sessionToken: session.token, body: body)
            } catch {
                // Try again next time something changes (or next launch).
                if self?.registeredSignature == signature {
                    self?.registeredSignature = nil
                }
            }
        })
    }

    private func track(_ task: Task<Void, Never>) {
        work.append(task)
    }

    /// Waits for the registrar's network and permission work (tests).
    func waitForPendingWork() async {
        while !work.isEmpty {
            let current = work
            work.removeAll()
            for task in current { await task.value }
        }
        await pendingUnregister?.value
    }

    // MARK: Taps

    /// A notification was tapped. The app shell opens the right tab as soon as it is on screen.
    public func didTapNotification(type: String?) {
        openRequest = NativePushOpenRequest(type: type)
    }

    public func consume(_ request: NativePushOpenRequest) {
        if openRequest?.id == request.id {
            openRequest = nil
        }
    }
}

#if canImport(SwiftUI)
private struct NativePushRegistrarKey: EnvironmentKey {
    static var defaultValue: NativePushRegistrar? { nil }
}

extension EnvironmentValues {
    /// Set by NativeAppHostView when the app turns push on; nil in previews and screenshot mode.
    public var nativePushRegistrar: NativePushRegistrar? {
        get { self[NativePushRegistrarKey.self] }
        set { self[NativePushRegistrarKey.self] = newValue }
    }
}
#endif

// MARK: - iPhone glue

#if os(iOS)
/// The phone's notification centre and Apple registration.
@MainActor
final class NativeSystemPush: NativePushSystem {
    func authorization() async -> NativePushAuthorization {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .notDetermined:
            return .notDetermined
        case .authorized, .provisional, .ephemeral:
            return .allowed
        case .denied:
            return .denied
        @unknown default:
            return .denied
        }
    }

    func requestAuthorization() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
    }

    func registerForRemoteNotifications() {
        UIApplication.shared.registerForRemoteNotifications()
    }
}

/// Wired into the app with `@UIApplicationDelegateAdaptor`. Hands Apple's token to the registrar,
/// shows notifications while the app is open, and routes taps.
@MainActor
public final class NativePushAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    public func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Set before launch finishes so a tap that opened the app is delivered here.
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NativePushRegistrar.shared.didRegister(deviceToken: deviceToken)
    }

    public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NativePushRegistrar.shared.didFailToRegister()
    }

    public nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    public nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let type = NativePushRouting.type(fromPayload: response.notification.request.content.userInfo)
        await MainActor.run {
            NativePushRegistrar.shared.didTapNotification(type: type)
        }
    }
}
#endif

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
// ask once after someone is signed in, register this phone with the website, stop all pushes
// whenever a session ends, let people choose what they get on Profile, and open the right tab
// when a notification is tapped.
//
// Server contract: POST /api/mobile/push/register and /api/mobile/push/unregister with the
// session's bearer token. The phone's Apple token travels in `expoPushToken` (historical name)
// as `apns:<sandbox|production>:<bundle id>:<device token as lowercase hex>`, with the chosen
// `notificationCategories` (INBOX, BOOKINGS, SYSTEM; an empty list means all off).

// MARK: - Pure helpers (no UIKit)

/// Which Apple push service the token belongs to: development-signed builds use the sandbox,
/// App Store, TestFlight and ad hoc builds use production.
public enum NativePushEnvironment: String, Sendable, Equatable {
    case sandbox
    case production

    /// The build's real `aps-environment`, read from its provisioning profile.
    /// - Simulator builds have no profile: the Debug/Release rule decides.
    /// - App Store and TestFlight installs carry no profile on the phone: production.
    /// - Builds installed from Xcode or ad hoc carry one: its `aps-environment` decides.
    /// - A profile that can't be read falls back to the Debug/Release rule.
    public static func resolve(profile: Data?, isSimulator: Bool, debugBuild: Bool) -> NativePushEnvironment {
        let fallback: NativePushEnvironment = debugBuild ? .sandbox : .production
        if isSimulator { return fallback }
        guard let profile else { return .production }
        return fromProvisioningProfile(profile) ?? fallback
    }

    /// Reads `Entitlements › aps-environment` from an `embedded.mobileprovision` (a signed wrapper
    /// around a plain plist).
    public static func fromProvisioningProfile(_ data: Data) -> NativePushEnvironment? {
        guard
            let text = String(data: data, encoding: .isoLatin1),
            let start = text.range(of: "<?xml"),
            let end = text.range(of: "</plist>", range: start.lowerBound..<text.endIndex),
            let plistData = String(text[start.lowerBound..<end.upperBound]).data(using: .isoLatin1),
            let plist = try? PropertyListSerialization.propertyList(from: plistData, format: nil) as? [String: Any],
            let entitlements = plist["Entitlements"] as? [String: Any],
            let aps = entitlements["aps-environment"] as? String
        else { return nil }
        switch aps {
        case "development": return .sandbox
        case "production": return .production
        default: return nil
        }
    }

    /// This build's environment. `debugBuild` comes from the app target's own `#if DEBUG`.
    public static func detect(debugBuild: Bool, bundle: Bundle = .main) -> NativePushEnvironment {
#if targetEnvironment(simulator)
        let isSimulator = true
#else
        let isSimulator = false
#endif
        let profile = bundle.url(forResource: "embedded", withExtension: "mobileprovision")
            .flatMap { try? Data(contentsOf: $0) }
        return resolve(profile: profile, isSimulator: isSimulator, debugBuild: debugBuild)
    }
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

/// What a person can switch on or off. Raw values are the website's names.
public enum NativePushCategory: String, CaseIterable, Sendable, Hashable {
    case inbox = "INBOX"
    case bookings = "BOOKINGS"
    case system = "SYSTEM"

    public var title: String {
        switch self {
        case .inbox: "Messages"
        case .bookings: "Bookings"
        case .system: "Studio announcements"
        }
    }

    public var helper: String? {
        switch self {
        case .system: "News from your studio, like timetable changes and new classes. You can switch this off at any time."
        case .inbox, .bookings: nil
        }
    }

    /// Members choose all three. Staff choose Messages and Bookings; their announcements setting is
    /// left as it is.
    public static func visible(for role: AppRole) -> [NativePushCategory] {
        role == .client ? allCases : [.inbox, .bookings]
    }

    /// The chosen ones in the website's order. An empty list means all off.
    public static func serverList(_ chosen: Set<NativePushCategory>) -> [String] {
        allCases.filter(chosen.contains).map(\.rawValue)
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
    public let notificationCategories: [String]

    public init(pushToken: String, device: NativePushDeviceInfo, categories: Set<NativePushCategory>) {
        self.expoPushToken = pushToken
        self.platform = "ios"
        self.deviceId = device.deviceId
        self.appVersion = device.appVersion
        self.buildNumber = device.buildNumber
        self.notificationCategories = NativePushCategory.serverList(categories)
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
        "studio_announcement",
        "waitlist_place_open"
    ]

    /// Inbox messages open the Inbox (when this person has one). Booking news, studio
    /// announcements and a place opening on a waiting list open a member's Bookings tab, or the
    /// first tab for staff. Anything else (including the test notification) leaves the app where it is.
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

    public static func conversationId(fromPayload payload: [AnyHashable: Any]) -> String? {
        guard let value = payload["conversationId"] as? String, value.range(of: "^[A-Za-z0-9_-]{8,64}$", options: .regularExpression) != nil else { return nil }
        return value
    }
}

/// The signed-in state the registrar cares about.
public struct NativePushSessionState: Equatable, Sendable {
    public let baseURL: URL
    public let token: String?
    public let isSignedIn: Bool
    public let isViewingAs: Bool
    /// Whose choices to use (studio and person); choices are kept per account on the phone.
    public let accountKey: String

    public init(baseURL: URL, token: String?, isSignedIn: Bool, isViewingAs: Bool, accountKey: String = "") {
        self.baseURL = baseURL
        self.token = token
        self.isSignedIn = isSignedIn
        self.isViewingAs = isViewingAs
        self.accountKey = accountKey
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
    func unregisterForRemoteNotifications()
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
    /// Breeze's "finished" notification names the chat to open.
    public var conversationId: String? = nil
}

/// Owns everything about push for one app run. Network work runs one item at a time, in order, so
/// a sign-out's unregister always lands after any registration that started before it. Network
/// failures are swallowed: the next launch (or the next change) tries again. Tokens are never
/// written to the log.
@MainActor
public final class NativePushRegistrar: ObservableObject {
    /// The one the app delegate and the app's host view share.
    public static let shared = NativePushRegistrar()

    /// A tapped notification for the app shell to route (consumed by SwiftUIAppShell).
    @Published public private(set) var openRequest: NativePushOpenRequest?
    /// The phone's notification permission, once known (shown on Profile).
    @Published public private(set) var authorization: NativePushAuthorization?
    /// What the signed-in person gets (all on until they change it).
    @Published public private(set) var categories: Set<NativePushCategory> = Set(NativePushCategory.allCases)

    public var environment: NativePushEnvironment
    private let bundleIdentifier: String?
    private let client: NativePushClientProtocol
    private let system: NativePushSystem?
    private let deviceInfo: @MainActor () -> NativePushDeviceInfo
    private let defaults: UserDefaults

    private struct Session: Equatable {
        let baseURL: URL
        let token: String
        let accountKey: String
    }

    /// The signed-in login the phone belongs to (never a "Switch view" login).
    private var session: Session?
    private var baseURL: URL?
    private var deviceToken: Data?
    /// "<session token>|<push token>|<categories>" the website last accepted (or is being sent).
    private var registeredSignature: String?
    /// Bumped whenever the login changes or ends, so older queued work knows it is out of date.
    private var generation = 0
    private var didAskSystem = false
    /// The tail of the one-at-a-time queue of website calls.
    private var queue: Task<Void, Never>?
    private var permissionWork: [Task<Void, Never>] = []

    static let categoriesKeyPrefix = "CurrentNative.push.categories."
    /// The push token the website last accepted, so a session that ends before Apple hands the
    /// token over again (e.g. a saved login that no longer works) can still be unregistered.
    static let lastRegisteredTokenKey = "CurrentNative.push.lastRegisteredToken"

    public init(
        environment: NativePushEnvironment = .production,
        bundleIdentifier: String? = Bundle.main.bundleIdentifier,
        client: NativePushClientProtocol = NativePushClient(),
        system: NativePushSystem? = nil,
        defaults: UserDefaults = .standard,
        deviceInfo: (@MainActor () -> NativePushDeviceInfo)? = nil
    ) {
        self.environment = environment
        self.bundleIdentifier = bundleIdentifier
        self.client = client
        self.defaults = defaults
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

    /// Makes every way a session ends (Sign out, account deletion, a saved login that no longer
    /// works, a studio mismatch) stop this phone's pushes first, while the login may still work.
    public func attach(to store: SessionStore) {
        store.onWillEndSession = { [weak self] sessionToken in
            self?.willEndSession(sessionToken: sessionToken)
        }
    }

    /// Called whenever the signed-in state changes (and once at launch). A real sign-in or a
    /// restored session asks for permission (only if never asked) and registers this phone.
    /// An owner's "Switch view" is ignored: the phone stays registered to the owner.
    public func sessionChanged(_ state: NativePushSessionState) {
        baseURL = state.baseURL
        if state.isViewingAs { return }
        guard let token = state.registrableToken else {
            if session != nil {
                session = nil
                generation += 1
            }
            return
        }
        let next = Session(baseURL: state.baseURL, token: token, accountKey: state.accountKey)
        if next != session {
            if session?.accountKey != next.accountKey || session == nil {
                categories = loadCategories(accountKey: next.accountKey)
            }
            session = next
            generation += 1
        }
        askSystemIfNeeded()
        registerWithServerIfNeeded()
    }

    /// Runs just before a session ends (see attach(to:)). Never waits and never fails the sign-out.
    /// Apple stops delivering to this phone straight away; the website is told too when there is a
    /// login to tell it with (best effort, after any registration still on its way).
    public func willEndSession(sessionToken: String? = nil) {
        openRequest = nil
        let ending = session
        let pushToken = serverPushToken ?? defaults.string(forKey: Self.lastRegisteredTokenKey)
        let token = ending?.token ?? sessionToken
        let base = ending?.baseURL ?? baseURL

        generation += 1
        session = nil
        registeredSignature = nil
        deviceToken = nil
        didAskSystem = false
        defaults.removeObject(forKey: Self.lastRegisteredTokenKey)
        system?.unregisterForRemoteNotifications()

        guard let token, !token.isEmpty, let base, let pushToken else { return }
        let client = self.client
        let body = NativePushUnregisterBody(pushToken: pushToken)
        enqueue {
            try? await client.unregister(baseURL: base, sessionToken: token, body: body)
        }
    }

    // MARK: Choices

    /// Switches one kind of notification on or off and tells the website straight away.
    public func setCategory(_ category: NativePushCategory, enabled: Bool) {
        if enabled {
            categories.insert(category)
        } else {
            categories.remove(category)
        }
        if let session {
            defaults.set(NativePushCategory.serverList(categories), forKey: Self.categoriesKeyPrefix + session.accountKey)
        }
        registerWithServerIfNeeded()
    }

    private func loadCategories(accountKey: String) -> Set<NativePushCategory> {
        guard let stored = defaults.array(forKey: Self.categoriesKeyPrefix + accountKey) as? [String] else {
            return Set(NativePushCategory.allCases)
        }
        return Set(stored.compactMap(NativePushCategory.init(rawValue:)))
    }

    // MARK: Permission

    /// Re-reads the phone's permission (Profile shows it; the person may have changed it in Settings).
    /// If they have just allowed it, the phone registers.
    public func refreshAuthorization() async {
        guard let system else { return }
        let status = await system.authorization()
        authorization = status
        if status == .allowed, session != nil, deviceToken == nil {
            system.registerForRemoteNotifications()
        }
    }

    /// "Turn on notifications" on Profile: the same question as after sign-in.
    public func requestPermission() {
        didAskSystem = false
        askSystemIfNeeded()
    }

    private func askSystemIfNeeded() {
        guard !didAskSystem, session != nil, let system else { return }
        didAskSystem = true
        permissionWork.append(Task { [weak self] in
            let status = await system.authorization()
            self?.authorization = status
            // Only ever asks when the person has never answered; "Don't Allow" is respected.
            var allowed = status == .allowed
            if status == .notDetermined {
                allowed = await system.requestAuthorization()
                self?.authorization = allowed ? .allowed : .denied
            }
            // Signed out while the question was on screen: leave the phone unregistered.
            guard allowed, self?.session != nil else { return }
            // Apple's token arrives in the app delegate, then didRegister(deviceToken:).
            system.registerForRemoteNotifications()
        })
    }

    // MARK: Apple registration

    public func didRegister(deviceToken: Data) {
        // A token that turns up after sign-out is ignored; the next sign-in asks Apple again.
        guard session != nil else { return }
        self.deviceToken = deviceToken
        registerWithServerIfNeeded()
    }

    public func didFailToRegister() {
        // Nothing to do: phones without a push profile land here. Retried next sign-in or launch.
    }

    // MARK: Website registration

    private func registerWithServerIfNeeded() {
        guard let session, let pushToken = serverPushToken else { return }
        let chosen = categories
        let signature = "\(session.token)|\(pushToken)|\(NativePushCategory.serverList(chosen).joined(separator: ","))"
        guard registeredSignature != signature else { return }
        registeredSignature = signature
        let client = self.client
        let body = NativePushRegisterBody(pushToken: pushToken, device: deviceInfo(), categories: chosen)
        let generation = self.generation
        enqueue { [weak self] in
            // Signed out (or someone else signed in) before this got its turn: skip it.
            guard let self, self.generation == generation else { return }
            do {
                try await client.register(baseURL: session.baseURL, sessionToken: session.token, body: body)
                // Remembered only while that login is still the current one. If it ended
                // meanwhile, its unregister is queued behind this call and switches it off.
                if self.generation == generation {
                    self.defaults.set(pushToken, forKey: Self.lastRegisteredTokenKey)
                }
            } catch {
                // Try again next time something changes (or next launch).
                if self.registeredSignature == signature {
                    self.registeredSignature = nil
                }
            }
        }
    }

    /// Adds one website call to the end of the queue.
    private func enqueue(_ operation: @escaping @MainActor () async -> Void) {
        let previous = queue
        queue = Task {
            await previous?.value
            await operation()
        }
    }

    /// Waits for the registrar's network and permission work (tests).
    func waitForPendingWork() async {
        while true {
            let permission = permissionWork
            permissionWork.removeAll()
            for task in permission { await task.value }
            let tail = queue
            await tail?.value
            if permissionWork.isEmpty, queue == tail { return }
        }
    }

    // MARK: Taps

    /// A notification was tapped. The app shell opens the right tab as soon as it is on screen.
    public func didTapNotification(type: String?, conversationId: String? = nil) {
        openRequest = NativePushOpenRequest(type: type, conversationId: conversationId)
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

// MARK: - Profile section

/// "Notifications" on Profile: what this person gets, or how to turn notifications on.
struct NativePushSettingsSection: View {
    @ObservedObject var registrar: NativePushRegistrar
    let role: AppRole
    let theme: StudioTheme
    let typography: StudioTypography
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if let authorization = registrar.authorization {
                NativeSection(title: "Notifications", theme: theme) {
                    card {
                        switch authorization {
                        case .allowed:
                            choices
                        case .denied:
                            settingsPrompt
                        case .notDetermined:
                            turnOnPrompt
                        }
                    }
                }
                .environment(\.nativeTypography, typography)
            }
        }
        .task { await registrar.refreshAuthorization() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await registrar.refreshAuthorization() }
            }
        }
    }

    private var choices: some View {
        let visible = NativePushCategory.visible(for: role)
        return VStack(alignment: .leading, spacing: 14) {
            ForEach(Array(visible.enumerated()), id: \.element) { index, category in
                if index > 0 {
                    Divider()
                }
                Toggle(isOn: Binding(
                    get: { registrar.categories.contains(category) },
                    set: { registrar.setCategory(category, enabled: $0) }
                )) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(category.title)
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        if let helper = category.helper {
                            Text(helper)
                                .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .tint(Color(studioHex: theme.primaryColorHex))
                .accessibilityIdentifier("profile.notifications.\(category.rawValue.lowercased())")
            }
        }
    }

    private var settingsPrompt: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Notifications are switched off for this app in iPhone Settings.")
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .fixedSize(horizontal: false, vertical: true)
            actionButton("Open Settings", identifier: "profile.notifications.settings") {
#if os(iOS)
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    openURL(url)
                }
#endif
            }
        }
    }

    private var turnOnPrompt: some View {
        actionButton("Turn on notifications", identifier: "profile.notifications.turn-on") {
            registrar.requestPermission()
        }
    }

    private func actionButton(_ title: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 13)
                .background(Color(studioHex: theme.primaryColorHex).opacity(0.10))
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(studioHex: theme.surfaceColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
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

    func unregisterForRemoteNotifications() {
        UIApplication.shared.unregisterForRemoteNotifications()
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

    /// A scanned QR code that launches the app arrives with the new window. It is kept for the first
    /// screen (NativeIncomingLinkInbox) in case the SwiftUI link handlers miss it on a cold start.
    /// The returned configuration is SwiftUI's own, unchanged.
    public func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        for activity in options.userActivities where activity.activityType == NSUserActivityTypeBrowsingWeb {
            if let url = activity.webpageURL { NativeIncomingLinkInbox.shared.add(url) }
        }
        for context in options.urlContexts {
            NativeIncomingLinkInbox.shared.add(context.url)
        }
        return UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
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
        let payload = response.notification.request.content.userInfo
        let type = NativePushRouting.type(fromPayload: payload)
        let conversationId = NativePushRouting.conversationId(fromPayload: payload)
        await MainActor.run {
            NativePushRegistrar.shared.didTapNotification(type: type, conversationId: conversationId)
        }
    }
}
#endif

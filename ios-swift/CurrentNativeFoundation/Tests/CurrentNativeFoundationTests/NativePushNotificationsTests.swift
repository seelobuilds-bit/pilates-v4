import Foundation
import Testing
@testable import CurrentNativeFoundation

// Push notifications on the iPhone apps (November 2026). The website stores Apple tokens as
// `apns:<environment>:<bundle id>:<hex>` in the old `expoPushToken` field, and taps open the
// same tabs as on Android.
@Suite("Push notifications")
struct NativePushNotificationsTests {
    private let base = URL(string: "https://www.thecurrent.app")!
    /// A real-looking 32-byte Apple device token.
    private let deviceToken = Data((0..<32).map { UInt8(($0 * 37 + 11) % 256) })
    private let device = NativePushDeviceInfo(deviceId: "VENDOR-ID", appVersion: "1.0.16", buildNumber: "52")
    /// The website's pattern (src/lib/apns.ts).
    private let serverPattern = /^apns:(sandbox|production):([A-Za-z0-9][A-Za-z0-9.-]{2,154}):([0-9a-f]{64,200})$/

    @Test func encodesTheDeviceTokenAsLowercaseHex() {
        #expect(NativePushToken.hex(Data([0x0a, 0x1b, 0xff, 0x00, 0x7f])) == "0a1bff007f")
        #expect(NativePushToken.hex(Data()) == "")
        let hex = NativePushToken.hex(deviceToken)
        #expect(hex.count == 64)
        #expect(hex == hex.lowercased())
        #expect(hex.hasPrefix("0b30"))
    }

    @Test func buildsTheServerTokenStringTheWebsiteAccepts() throws {
        let production = try #require(NativePushToken.serverToken(deviceToken: deviceToken, environment: .production, bundleIdentifier: "com.reformedpilates.app"))
        #expect(production == "apns:production:com.reformedpilates.app:\(NativePushToken.hex(deviceToken))")
        #expect(production.wholeMatch(of: serverPattern) != nil)

        let sandbox = try #require(NativePushToken.serverToken(deviceToken: deviceToken, environment: .sandbox, bundleIdentifier: "com.riverflowpilates.app"))
        let match = try #require(sandbox.wholeMatch(of: serverPattern))
        #expect(match.output.1 == "sandbox")
        #expect(match.output.2 == "com.riverflowpilates.app")

        // 80-byte tokens (seen on the simulator) still fit.
        let long = try #require(NativePushToken.serverToken(deviceToken: Data(repeating: 0xC4, count: 80), environment: .sandbox, bundleIdentifier: "com.reformedpilates.app"))
        #expect(long.wholeMatch(of: serverPattern) != nil)

        #expect(NativePushToken.serverToken(deviceToken: deviceToken, environment: .production, bundleIdentifier: nil) == nil)
        #expect(NativePushToken.serverToken(deviceToken: deviceToken, environment: .production, bundleIdentifier: " ") == nil)
        #expect(NativePushToken.serverToken(deviceToken: Data(), environment: .production, bundleIdentifier: "com.reformedpilates.app") == nil)
    }

    @Test func buildsTheRequestBodies() throws {
        let token = "apns:production:com.reformedpilates.app:\(NativePushToken.hex(deviceToken))"
        let register = try json(NativePushRegisterBody(pushToken: token, device: device, categories: Set(NativePushCategory.allCases)))
        #expect(register["expoPushToken"] as? String == token)
        #expect(register["platform"] as? String == "ios")
        #expect(register["deviceId"] as? String == "VENDOR-ID")
        #expect(register["appVersion"] as? String == "1.0.16")
        #expect(register["buildNumber"] as? String == "52")
        #expect(register["notificationCategories"] as? [String] == ["INBOX", "BOOKINGS", "SYSTEM"])
        #expect(register.count == 6)

        let unregister = try json(NativePushUnregisterBody(pushToken: token))
        #expect(unregister as? [String: String] == ["expoPushToken": token])
    }

    @Test func sendsOnlyTheChosenCategories() throws {
        let token = "apns:sandbox:com.reformedpilates.app:\(NativePushToken.hex(deviceToken))"
        func categories(_ chosen: Set<NativePushCategory>) throws -> [String]? {
            try json(NativePushRegisterBody(pushToken: token, device: device, categories: chosen))["notificationCategories"] as? [String]
        }
        #expect(try categories([.system, .inbox, .bookings]) == ["INBOX", "BOOKINGS", "SYSTEM"])
        #expect(try categories([.system, .inbox]) == ["INBOX", "SYSTEM"])
        #expect(try categories([.bookings]) == ["BOOKINGS"])
        // All off is an empty list (the website reads that as "send nothing").
        #expect(try categories([]) == [])

        #expect(NativePushCategory.visible(for: .client) == [.inbox, .bookings, .system])
        #expect(NativePushCategory.visible(for: .owner) == [.inbox, .bookings])
        #expect(NativePushCategory.visible(for: .teacher) == [.inbox, .bookings])
        #expect(NativePushCategory.inbox.title == "Messages")
        #expect(NativePushCategory.bookings.title == "Bookings")
        #expect(NativePushCategory.system.title == "Studio announcements")
        #expect(NativePushCategory.system.helper == "News from your studio, like timetable changes and new classes. You can switch this off at any time.")
    }

    @Test func routesTapsToTheRightTab() {
        let member = RoleWorkspaceFactory.make(role: .client).tabs
        let owner = RoleWorkspaceFactory.make(role: .owner).tabs
        let teacher = RoleWorkspaceFactory.make(role: .teacher).tabs

        #expect(NativePushRouting.tab(forType: "mobile_inbox_message", role: .client, tabs: member) == .inbox)
        #expect(NativePushRouting.tab(forType: "mobile_inbox_message", role: .client, tabs: [.bookings, .plans, .profile]) == nil)
        for type in ["mobile_booking_created", "mobile_booking_reactivated", "mobile_booking_cancelled", "studio_announcement", "waitlist_place_open"] {
            #expect(NativePushRouting.tab(forType: type, role: .client, tabs: member) == .bookings)
            #expect(NativePushRouting.tab(forType: type, role: .owner, tabs: owner) == .schedule)
            #expect(NativePushRouting.tab(forType: type, role: .teacher, tabs: teacher) == .schedule)
        }
        #expect(NativePushRouting.tab(forType: " Studio_Announcement ", role: .client, tabs: member) == .bookings)
        #expect(NativePushRouting.tab(forType: "mobile_push_test", role: .client, tabs: member) == nil)
        #expect(NativePushRouting.tab(forType: "something_new", role: .owner, tabs: owner) == nil)
        #expect(NativePushRouting.tab(forType: nil, role: .client, tabs: member) == nil)
        #expect(NativePushRouting.type(fromPayload: ["type": "studio_announcement", "aps": ["alert": "Hi"]]) == "studio_announcement")
        #expect(NativePushRouting.type(fromPayload: [:]) == nil)
    }

    @Test func onlyARealSignedInSessionIsRegistered() {
        #expect(NativePushSessionState(baseURL: base, token: "owner", isSignedIn: true, isViewingAs: false).registrableToken == "owner")
        #expect(NativePushSessionState(baseURL: base, token: "view", isSignedIn: true, isViewingAs: true).registrableToken == nil)
        // A saved login waiting to be confirmed (sign-in screen territory) is not registered yet.
        #expect(NativePushSessionState(baseURL: base, token: "saved", isSignedIn: false, isViewingAs: false).registrableToken == nil)
        #expect(NativePushSessionState(baseURL: base, token: nil, isSignedIn: false, isViewingAs: false).registrableToken == nil)
    }

    @Test func readsTheBuildsRealPushEnvironment() {
        let development = profile(aps: "development")
        let production = profile(aps: "production")
        #expect(NativePushEnvironment.fromProvisioningProfile(development) == .sandbox)
        #expect(NativePushEnvironment.fromProvisioningProfile(production) == .production)
        #expect(NativePushEnvironment.fromProvisioningProfile(profile(aps: nil)) == nil)
        #expect(NativePushEnvironment.fromProvisioningProfile(Data([0x30, 0x82, 0x00])) == nil)

        // A Release build installed from Xcode is development-signed: sandbox, not production.
        #expect(NativePushEnvironment.resolve(profile: development, isSimulator: false, debugBuild: false) == .sandbox)
        #expect(NativePushEnvironment.resolve(profile: production, isSimulator: false, debugBuild: true) == .production)
        // App Store and TestFlight installs carry no profile.
        #expect(NativePushEnvironment.resolve(profile: nil, isSimulator: false, debugBuild: false) == .production)
        // The simulator and unreadable profiles follow Debug/Release.
        #expect(NativePushEnvironment.resolve(profile: nil, isSimulator: true, debugBuild: true) == .sandbox)
        #expect(NativePushEnvironment.resolve(profile: nil, isSimulator: true, debugBuild: false) == .production)
        #expect(NativePushEnvironment.resolve(profile: Data([1, 2, 3]), isSimulator: false, debugBuild: true) == .sandbox)
    }

    private func json<T: Encodable>(_ value: T) throws -> [String: Any] {
        let data = try JSONEncoder().encode(value)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// A stand-in for embedded.mobileprovision: signed-wrapper bytes around a plist.
    private func profile(aps: String?) -> Data {
        let entitlements = aps.map { "<key>aps-environment</key><string>\($0)</string>" } ?? ""
        let plist = """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0"><dict><key>Name</key><string>Test</string><key>Entitlements</key><dict>\(entitlements)<key>application-identifier</key><string>QD4897N7DH.com.reformedpilates.app</string></dict></dict></plist>
        """
        return Data([0x30, 0x82, 0x4e, 0x1f, 0x06, 0x09, 0xff, 0x00]) + Data(plist.utf8) + Data([0xa0, 0x82, 0x0d, 0x00])
    }
}

// MARK: - The registrar

extension NativePushNotificationsTests {
    @MainActor
    private func makeRegistrar(
        system: StubPushSystem = StubPushSystem(status: .allowed, answer: true),
        client: RecordingPushClient = RecordingPushClient(),
        defaults: UserDefaults? = nil
    ) -> NativePushRegistrar {
        let registrar = NativePushRegistrar(
            environment: .sandbox,
            bundleIdentifier: "com.reformedpilates.app",
            client: client,
            system: system,
            defaults: defaults ?? freshDefaults(),
            deviceInfo: { [device] in device }
        )
        system.onRegister = { [deviceToken, weak registrar] in registrar?.didRegister(deviceToken: deviceToken) }
        return registrar
    }

    private func freshDefaults() -> UserDefaults {
        UserDefaults(suiteName: "NativePushTests-\(UUID().uuidString)")!
    }

    private var pushToken: String { "apns:sandbox:com.reformedpilates.app:\(NativePushToken.hex(deviceToken))" }

    private func signedIn(_ token: String, account: String = "reformed:user-1", viewingAs: Bool = false) -> NativePushSessionState {
        NativePushSessionState(baseURL: base, token: token, isSignedIn: true, isViewingAs: viewingAs, accountKey: account)
    }

    @Test @MainActor func asksOnceAfterSignInThenRegistersThePhone() async {
        let system = StubPushSystem(status: .notDetermined, answer: true)
        let client = RecordingPushClient()
        let registrar = makeRegistrar(system: system, client: client)

        registrar.sessionChanged(NativePushSessionState(baseURL: base, token: nil, isSignedIn: false, isViewingAs: false))
        await registrar.waitForPendingWork()
        #expect(system.requests == 0, "never asks on the sign-in screen")

        registrar.sessionChanged(signedIn("owner-token"))
        await registrar.waitForPendingWork()
        #expect(system.requests == 1)
        #expect(system.registrations == 1)
        #expect(registrar.authorization == .allowed)
        #expect(await client.calls == [.register(sessionToken: "owner-token", pushToken: pushToken, categories: ["INBOX", "BOOKINGS", "SYSTEM"])])

        // The same login again (e.g. back from "Switch view") does nothing new.
        registrar.sessionChanged(signedIn("owner-token"))
        await registrar.waitForPendingWork()
        #expect(system.requests == 1)
        #expect(await client.calls.count == 1)
    }

    @Test @MainActor func skipsSwitchViewAndUnregistersWithTheOwnersLogin() async {
        let system = StubPushSystem(status: .allowed, answer: true)
        let client = RecordingPushClient()
        let registrar = makeRegistrar(system: system, client: client)

        registrar.sessionChanged(signedIn("owner-token"))
        await registrar.waitForPendingWork()
        #expect(system.requests == 0, "already allowed: no question")

        registrar.sessionChanged(signedIn("view-token", account: "reformed:member-9", viewingAs: true))
        await registrar.waitForPendingWork()
        #expect(await client.calls.count == 1, "a view login is never registered")

        registrar.willEndSession(sessionToken: "owner-token")
        await registrar.waitForPendingWork()
        #expect(await client.calls.last == .unregister(sessionToken: "owner-token", pushToken: pushToken))
        #expect(system.unregistrations == 1)
        #expect(await client.registeredTokens.isEmpty)
    }

    @Test @MainActor func respectsNoAndRetriesAfterANetworkFailure() async {
        let refused = StubPushSystem(status: .denied, answer: true)
        let quiet = RecordingPushClient()
        let registrarRefused = makeRegistrar(system: refused, client: quiet)
        registrarRefused.sessionChanged(signedIn("member"))
        await registrarRefused.waitForPendingWork()
        #expect(refused.requests == 0)
        #expect(refused.registrations == 0)
        #expect(registrarRefused.authorization == .denied)
        registrarRefused.willEndSession(sessionToken: "member")
        await registrarRefused.waitForPendingWork()
        #expect(await quiet.calls.isEmpty, "nothing to unregister without a token")
        #expect(refused.unregistrations == 1, "Apple is still told to stop")

        let flaky = RecordingPushClient(failRegistrations: 1)
        let registrar = makeRegistrar(client: flaky)
        registrar.sessionChanged(signedIn("member"))
        await registrar.waitForPendingWork()
        registrar.sessionChanged(signedIn("member"))
        await registrar.waitForPendingWork()
        #expect(await flaky.calls.count == 2, "a failed registration is tried again")
    }

    @Test @MainActor func unregisterWaitsForARegistrationStillOnItsWay() async {
        let client = RecordingPushClient(registerDelay: .milliseconds(80))
        let registrar = makeRegistrar(client: client)

        // Sign in, then sign out within one round trip.
        registrar.sessionChanged(signedIn("member-a"))
        // Wait until the registration has reached the website, then sign out.
        while await client.events.isEmpty { await Task.yield() }
        registrar.willEndSession(sessionToken: "member-a")
        await registrar.waitForPendingWork()

        #expect(await client.events == ["register-start", "register-end", "unregister"])
        #expect(await client.registeredTokens.isEmpty, "the phone is not left registered to member A")
    }

    @Test @MainActor func aRegistrationQueuedBeforeSignOutNeverReachesTheWebsite() async {
        let client = RecordingPushClient(registerDelay: .milliseconds(50))
        let registrar = makeRegistrar(client: client)

        registrar.sessionChanged(signedIn("member-a"))
        await registrar.waitForPendingWork()
        // A switch change queues a second registration; sign-out happens before it starts.
        registrar.setCategory(.system, enabled: false)
        registrar.setCategory(.inbox, enabled: false)
        registrar.willEndSession(sessionToken: "member-a")
        await registrar.waitForPendingWork()

        #expect(await client.registeredTokens.isEmpty)
        #expect(await client.calls.count == 2, "the queued registrations were skipped")
        #expect(await client.calls.last == .unregister(sessionToken: "member-a", pushToken: pushToken))
        // A late token from Apple after sign-out is ignored.
        registrar.didRegister(deviceToken: deviceToken)
        await registrar.waitForPendingWork()
        #expect(await client.registeredTokens.isEmpty)
    }

    @Test @MainActor func switchesReRegisterStraightAwayAndAreKeptPerAccount() async {
        let defaults = freshDefaults()
        let client = RecordingPushClient()
        let registrar = makeRegistrar(client: client, defaults: defaults)

        registrar.sessionChanged(signedIn("member-a", account: "reformed:member-a"))
        await registrar.waitForPendingWork()
        registrar.setCategory(.system, enabled: false)
        await registrar.waitForPendingWork()
        #expect(await client.lastCategories == ["INBOX", "BOOKINGS"])
        registrar.setCategory(.inbox, enabled: false)
        registrar.setCategory(.bookings, enabled: false)
        await registrar.waitForPendingWork()
        #expect(await client.lastCategories == [], "all off is an empty list")

        // Survives a relaunch for the same account; another account starts all on.
        let relaunched = makeRegistrar(client: RecordingPushClient(), defaults: defaults)
        relaunched.sessionChanged(signedIn("member-a-2", account: "reformed:member-a"))
        #expect(relaunched.categories.isEmpty)
        let other = makeRegistrar(client: RecordingPushClient(), defaults: defaults)
        other.sessionChanged(signedIn("member-b", account: "reformed:member-b"))
        #expect(other.categories == Set(NativePushCategory.allCases))
    }

    @Test @MainActor func staffSwitchesLeaveAnnouncementsAsTheyAre() async {
        let client = RecordingPushClient()
        let registrar = makeRegistrar(client: client)
        registrar.sessionChanged(signedIn("owner-token", account: "reformed:owner"))
        await registrar.waitForPendingWork()
        // Staff only see Messages and Bookings; switching both off keeps SYSTEM.
        for category in NativePushCategory.visible(for: .owner) {
            registrar.setCategory(category, enabled: false)
        }
        await registrar.waitForPendingWork()
        #expect(await client.lastCategories == ["SYSTEM"])
    }

    @Test @MainActor func everySessionEndCleansUpLikeSignOut() async {
        // Manual sign-out and the automatic ends (saved login fails, studio mismatch, account
        // deletion) all go through SessionStore.endSession().
        let defaults = freshDefaults()
        let system = StubPushSystem(status: .allowed, answer: true)
        let client = RecordingPushClient()
        let registrar = makeRegistrar(system: system, client: client, defaults: defaults)
        let store = SessionStore(defaults: freshDefaults())
        registrar.attach(to: store)

        let user = MobileSessionUser(
            id: "member-1", role: .client, email: "m@example.com", firstName: "M", lastName: "One",
            studio: StudioSessionStudio(id: "studio", name: "Studio", subdomain: "reformed", primaryColor: nil, currency: "EUR")
        )
        store.startSession(user: user, token: "member-token")
        registrar.sessionChanged(signedIn("member-token"))
        await registrar.waitForPendingWork()
        #expect(await client.registeredTokens == [pushToken])

        store.endSession()
        await registrar.waitForPendingWork()
        #expect(system.unregistrations == 1)
        #expect(await client.registeredTokens.isEmpty)

        // Next launch: a saved login the website no longer accepts. The registrar never saw a
        // session this run, but Apple is still told to stop and the website is tried with the
        // token that is ending and the push token remembered from last time.
        let nextLaunchSystem = StubPushSystem(status: .allowed, answer: true)
        let nextLaunchClient = RecordingPushClient()
        let nextLaunch = makeRegistrar(system: nextLaunchSystem, client: nextLaunchClient, defaults: defaults)
        defaults.set(pushToken, forKey: NativePushRegistrar.lastRegisteredTokenKey)
        let savedStore = SessionStore(token: "expired-token", defaults: freshDefaults())
        nextLaunch.attach(to: savedStore)
        nextLaunch.sessionChanged(NativePushSessionState(baseURL: base, token: "expired-token", isSignedIn: false, isViewingAs: false))
        savedStore.endSession()
        await nextLaunch.waitForPendingWork()
        #expect(nextLaunchSystem.unregistrations == 1)
        #expect(nextLaunchSystem.registrations == 0, "never registers before a confirmed sign-in")
        #expect(await nextLaunchClient.calls == [.unregister(sessionToken: "expired-token", pushToken: pushToken)])
        #expect(defaults.string(forKey: NativePushRegistrar.lastRegisteredTokenKey) == nil)

        // The next confirmed sign-in asks Apple for a token again.
        nextLaunch.sessionChanged(signedIn("fresh-token"))
        await nextLaunch.waitForPendingWork()
        #expect(nextLaunchSystem.registrations == 1)
        #expect(await nextLaunchClient.registeredTokens == [pushToken])
    }

    @Test @MainActor func profileButtonAsksTheSameQuestion() async {
        let system = StubPushSystem(status: .notDetermined, answer: false)
        let registrar = makeRegistrar(system: system)
        registrar.sessionChanged(signedIn("member"))
        await registrar.waitForPendingWork()
        #expect(registrar.authorization == .denied)
        #expect(system.requests == 1)

        system.status = .notDetermined
        system.answer = true
        registrar.requestPermission()
        await registrar.waitForPendingWork()
        #expect(system.requests == 2)
        #expect(registrar.authorization == .allowed)
        #expect(system.registrations == 1)
    }

    @Test @MainActor func holdsATapUntilTheAppConsumesIt() {
        let registrar = makeRegistrar()
        registrar.didTapNotification(type: "studio_announcement")
        let request = registrar.openRequest
        #expect(request?.type == "studio_announcement")
        registrar.consume(request!)
        #expect(registrar.openRequest == nil)
    }
}

@MainActor
private final class StubPushSystem: NativePushSystem {
    var status: NativePushAuthorization
    var answer: Bool
    var requests = 0
    var registrations = 0
    var unregistrations = 0
    var onRegister: (() -> Void)?

    init(status: NativePushAuthorization, answer: Bool) {
        self.status = status
        self.answer = answer
    }

    func authorization() async -> NativePushAuthorization { status }

    func requestAuthorization() async -> Bool {
        requests += 1
        status = answer ? .allowed : .denied
        return answer
    }

    func registerForRemoteNotifications() {
        registrations += 1
        onRegister?()
    }

    func unregisterForRemoteNotifications() {
        unregistrations += 1
    }
}

/// Records calls in order and keeps what the website would hold, like the real tables.
private actor RecordingPushClient: NativePushClientProtocol {
    enum Call: Equatable {
        case register(sessionToken: String, pushToken: String, categories: [String])
        case unregister(sessionToken: String, pushToken: String)
    }

    private(set) var calls: [Call] = []
    private(set) var events: [String] = []
    private(set) var registeredTokens: Set<String> = []
    private(set) var lastCategories: [String]?
    private var failRegistrations: Int
    private let registerDelay: Duration?

    init(failRegistrations: Int = 0, registerDelay: Duration? = nil) {
        self.failRegistrations = failRegistrations
        self.registerDelay = registerDelay
    }

    func register(baseURL: URL, sessionToken: String, body: NativePushRegisterBody) async throws {
        calls.append(.register(sessionToken: sessionToken, pushToken: body.expoPushToken, categories: body.notificationCategories))
        events.append("register-start")
        if let registerDelay {
            try? await Task.sleep(for: registerDelay)
        }
        events.append("register-end")
        if failRegistrations > 0 {
            failRegistrations -= 1
            throw URLError(.notConnectedToInternet)
        }
        registeredTokens.insert(body.expoPushToken)
        lastCategories = body.notificationCategories
    }

    func unregister(baseURL: URL, sessionToken: String, body: NativePushUnregisterBody) async throws {
        calls.append(.unregister(sessionToken: sessionToken, pushToken: body.expoPushToken))
        events.append("unregister")
        registeredTokens.remove(body.expoPushToken)
    }
}

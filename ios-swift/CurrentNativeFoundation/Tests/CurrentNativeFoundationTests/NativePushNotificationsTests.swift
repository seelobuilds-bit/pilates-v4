import Foundation
import Testing
@testable import CurrentNativeFoundation

// Push notifications on the iPhone apps (November 2026). The website stores Apple tokens as
// `apns:<environment>:<bundle id>:<hex>` in the old `expoPushToken` field, and taps open the
// same tabs as on Android.
@Suite("Push notifications")
struct NativePushNotificationsTests {
    private let base = URL(string: "https://www.thecurrent.app")!
    private let deviceToken = Data([0x0a, 0x1b, 0xff, 0x00, 0x7f])
    private let device = NativePushDeviceInfo(deviceId: "VENDOR-ID", appVersion: "1.0.16", buildNumber: "52")

    @Test func encodesTheDeviceTokenAsLowercaseHex() {
        #expect(NativePushToken.hex(deviceToken) == "0a1bff007f")
        #expect(NativePushToken.hex(Data()) == "")
        #expect(NativePushToken.hex(Data(repeating: 0xAB, count: 32)).count == 64)
    }

    @Test func buildsTheServerTokenString() {
        #expect(
            NativePushToken.serverToken(deviceToken: deviceToken, environment: .production, bundleIdentifier: "com.reformedpilates.app")
                == "apns:production:com.reformedpilates.app:0a1bff007f"
        )
        #expect(
            NativePushToken.serverToken(deviceToken: deviceToken, environment: .sandbox, bundleIdentifier: "com.riverflowpilates.app")
                == "apns:sandbox:com.riverflowpilates.app:0a1bff007f"
        )
        #expect(NativePushToken.serverToken(deviceToken: deviceToken, environment: .production, bundleIdentifier: nil) == nil)
        #expect(NativePushToken.serverToken(deviceToken: deviceToken, environment: .production, bundleIdentifier: " ") == nil)
        #expect(NativePushToken.serverToken(deviceToken: Data(), environment: .production, bundleIdentifier: "com.reformedpilates.app") == nil)
    }

    @Test func buildsTheRequestBodies() throws {
        let token = "apns:production:com.reformedpilates.app:0a1bff007f"
        let register = try json(NativePushRegisterBody(pushToken: token, device: device))
        #expect(register == [
            "expoPushToken": token,
            "platform": "ios",
            "deviceId": "VENDOR-ID",
            "appVersion": "1.0.16",
            "buildNumber": "52"
        ])
        let unregister = try json(NativePushUnregisterBody(pushToken: token))
        #expect(unregister == ["expoPushToken": token])
    }

    @Test func routesTapsToTheRightTab() {
        let member = RoleWorkspaceFactory.make(role: .client).tabs
        let owner = RoleWorkspaceFactory.make(role: .owner).tabs
        let teacher = RoleWorkspaceFactory.make(role: .teacher).tabs

        #expect(NativePushRouting.tab(forType: "mobile_inbox_message", role: .client, tabs: member) == .inbox)
        #expect(NativePushRouting.tab(forType: "mobile_inbox_message", role: .client, tabs: [.bookings, .plans, .profile]) == nil)
        for type in ["mobile_booking_created", "mobile_booking_reactivated", "mobile_booking_cancelled", "studio_announcement"] {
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

    private func json<T: Encodable>(_ value: T) throws -> [String: String] {
        let data = try JSONEncoder().encode(value)
        return try JSONDecoder().decode([String: String].self, from: data)
    }
}

extension NativePushNotificationsTests {
    @MainActor
    private func makeRegistrar(system: StubPushSystem, client: RecordingPushClient) -> NativePushRegistrar {
        let registrar = NativePushRegistrar(
            environment: .sandbox,
            bundleIdentifier: "com.reformedpilates.app",
            client: client,
            system: system,
            deviceInfo: { [device] in device }
        )
        system.onRegister = { [deviceToken, weak registrar] in registrar?.didRegister(deviceToken: deviceToken) }
        return registrar
    }

    @Test @MainActor func asksOnceAfterSignInThenRegistersThePhone() async {
        let system = StubPushSystem(status: .notDetermined, answer: true)
        let client = RecordingPushClient()
        let registrar = makeRegistrar(system: system, client: client)

        registrar.sessionChanged(NativePushSessionState(baseURL: base, token: nil, isSignedIn: false, isViewingAs: false))
        await registrar.waitForPendingWork()
        #expect(system.requests == 0, "never asks on the sign-in screen")

        registrar.sessionChanged(NativePushSessionState(baseURL: base, token: "owner-token", isSignedIn: true, isViewingAs: false))
        await registrar.waitForPendingWork()
        #expect(system.requests == 1)
        #expect(system.registrations == 1)
        #expect(await client.calls == [
            .register(sessionToken: "owner-token", pushToken: "apns:sandbox:com.reformedpilates.app:0a1bff007f")
        ])

        // The same login again (e.g. back from "Switch view") does nothing new.
        registrar.sessionChanged(NativePushSessionState(baseURL: base, token: "owner-token", isSignedIn: true, isViewingAs: false))
        await registrar.waitForPendingWork()
        #expect(system.requests == 1)
        #expect(await client.calls.count == 1)
    }

    @Test @MainActor func skipsSwitchViewAndUnregistersWithTheOwnersLogin() async {
        let system = StubPushSystem(status: .allowed, answer: true)
        let client = RecordingPushClient()
        let registrar = makeRegistrar(system: system, client: client)

        registrar.sessionChanged(NativePushSessionState(baseURL: base, token: "owner-token", isSignedIn: true, isViewingAs: false))
        await registrar.waitForPendingWork()
        #expect(system.requests == 0, "already allowed: no question")

        registrar.sessionChanged(NativePushSessionState(baseURL: base, token: "view-token", isSignedIn: true, isViewingAs: true))
        await registrar.waitForPendingWork()
        #expect(await client.calls.count == 1, "a view login is never registered")

        registrar.willEndSession()
        await registrar.waitForPendingWork()
        #expect(await client.calls.last == .unregister(sessionToken: "owner-token", pushToken: "apns:sandbox:com.reformedpilates.app:0a1bff007f"))
    }

    @Test @MainActor func respectsNoAndRetriesAfterANetworkFailure() async {
        let refused = StubPushSystem(status: .denied, answer: true)
        let quiet = RecordingPushClient()
        let registrarRefused = makeRegistrar(system: refused, client: quiet)
        registrarRefused.sessionChanged(NativePushSessionState(baseURL: base, token: "member", isSignedIn: true, isViewingAs: false))
        await registrarRefused.waitForPendingWork()
        #expect(refused.requests == 0)
        #expect(refused.registrations == 0)
        registrarRefused.willEndSession()
        await registrarRefused.waitForPendingWork()
        #expect(await quiet.calls.isEmpty, "nothing to unregister without a token")

        let system = StubPushSystem(status: .allowed, answer: true)
        let flaky = RecordingPushClient(failRegistrations: 1)
        let registrar = makeRegistrar(system: system, client: flaky)
        registrar.sessionChanged(NativePushSessionState(baseURL: base, token: "member", isSignedIn: true, isViewingAs: false))
        await registrar.waitForPendingWork()
        registrar.sessionChanged(NativePushSessionState(baseURL: base, token: "member", isSignedIn: true, isViewingAs: false))
        await registrar.waitForPendingWork()
        #expect(await flaky.calls.count == 2, "a failed registration is tried again")
    }

    @Test @MainActor func holdsATapUntilTheAppConsumesIt() {
        let registrar = makeRegistrar(system: StubPushSystem(status: .allowed, answer: true), client: RecordingPushClient())
        registrar.didTapNotification(type: "studio_announcement")
        let request = registrar.openRequest
        #expect(request?.type == "studio_announcement")
        registrar.consume(request!)
        #expect(registrar.openRequest == nil)
    }
}

@MainActor
private final class StubPushSystem: NativePushSystem {
    let status: NativePushAuthorization
    let answer: Bool
    var requests = 0
    var registrations = 0
    var onRegister: (() -> Void)?

    init(status: NativePushAuthorization, answer: Bool) {
        self.status = status
        self.answer = answer
    }

    func authorization() async -> NativePushAuthorization { status }

    func requestAuthorization() async -> Bool {
        requests += 1
        return answer
    }

    func registerForRemoteNotifications() {
        registrations += 1
        onRegister?()
    }
}

private actor RecordingPushClient: NativePushClientProtocol {
    enum Call: Equatable {
        case register(sessionToken: String, pushToken: String)
        case unregister(sessionToken: String, pushToken: String)
    }

    private(set) var calls: [Call] = []
    private var failRegistrations: Int

    init(failRegistrations: Int = 0) {
        self.failRegistrations = failRegistrations
    }

    func register(baseURL: URL, sessionToken: String, body: NativePushRegisterBody) async throws {
        calls.append(.register(sessionToken: sessionToken, pushToken: body.expoPushToken))
        if failRegistrations > 0 {
            failRegistrations -= 1
            throw URLError(.notConnectedToInternet)
        }
    }

    func unregister(baseURL: URL, sessionToken: String, body: NativePushUnregisterBody) async throws {
        calls.append(.unregister(sessionToken: sessionToken, pushToken: body.expoPushToken))
    }
}

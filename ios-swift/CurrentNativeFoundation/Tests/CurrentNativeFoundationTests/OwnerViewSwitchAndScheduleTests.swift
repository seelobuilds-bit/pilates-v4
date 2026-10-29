import XCTest
@testable import CurrentNativeFoundation

final class OwnerViewSwitchAndScheduleTests: XCTestCase {
    private func login(role: AppRole, expiresIn: Int = 43_200) -> NativeLoginResponse {
        NativeLoginResponse(
            token: "token-\(role.rawValue)",
            expiresIn: expiresIn,
            user: MobileSessionUser(
                id: "user-\(role.rawValue)",
                role: role,
                email: "\(role.rawValue.lowercased())@example.com",
                firstName: "Test",
                lastName: role.rawValue.capitalized,
                studio: StudioSessionStudio(id: "studio", name: "Studio", subdomain: "studio", primaryColor: nil, currency: "EUR")
            )
        )
    }

    func testViewCacheReusesALoginUntilItIsAboutToExpire() {
        var cache = NativeViewSessionCache()
        let now = Date()
        cache.store(login(role: .client), for: .client, now: now)

        XCTAssertEqual(cache.session(for: .client, now: now)?.token, "token-CLIENT")
        XCTAssertNil(cache.session(for: .teacher, now: now))
        XCTAssertNil(cache.session(for: .client, now: now.addingTimeInterval(43_200 - 60)), "drops a login with under two minutes left")

        cache.removeAll()
        XCTAssertNil(cache.session(for: .client, now: now))
    }

    @MainActor
    func testStartViewingKeepsTheOwnerLoginAndNeverSavesTheViewLogin() {
        let defaults = UserDefaults(suiteName: "OwnerViewSwitchTests-\(UUID().uuidString)")!
        let store = SessionStore(defaults: defaults)
        let owner = login(role: .owner)
        store.startSession(user: owner.user, token: owner.token)

        let member = login(role: .client)
        store.startViewing(user: member.user, token: member.token)
        XCTAssertEqual(store.role, .client)
        XCTAssertEqual(store.token, "token-CLIENT")
        XCTAssertTrue(store.isViewingAs)
        XCTAssertEqual(defaults.string(forKey: "CurrentNative.session.token"), "token-OWNER", "the phone only ever saves the owner's login")

        // A view can't be stacked on another view.
        store.startViewing(user: login(role: .teacher).user, token: "token-TEACHER")
        XCTAssertEqual(store.token, "token-CLIENT")

        store.stopViewing()
        XCTAssertEqual(store.role, .owner)
        XCTAssertEqual(store.token, "token-OWNER")
        XCTAssertFalse(store.isViewingAs)
    }

    @MainActor
    func testOnlyAnOwnerCanStartViewing() {
        let store = SessionStore(defaults: UserDefaults(suiteName: "OwnerViewSwitchTests-\(UUID().uuidString)")!)
        let member = login(role: .client)
        store.startSession(user: member.user, token: member.token)
        store.startViewing(user: login(role: .teacher).user, token: "token-TEACHER")
        XCTAssertEqual(store.role, .client)
        XCTAssertFalse(store.isViewingAs)
    }

    func testScheduleHeadingMatchesTheDayPicked() {
        let calendar = Calendar.current
        let now = calendar.date(from: DateComponents(year: 2026, month: 10, day: 26, hour: 14))!
        XCTAssertEqual(NativeLiveMapper.scheduleDayLabel(for: now, now: now), "Today")
        XCTAssertEqual(NativeLiveMapper.scheduleDayLabel(for: calendar.date(byAdding: .day, value: 1, to: now)!, now: now), "Tomorrow")
        XCTAssertEqual(NativeLiveMapper.scheduleDayLabel(for: calendar.date(byAdding: .day, value: -1, to: now)!, now: now), "Yesterday")
        XCTAssertEqual(NativeLiveMapper.scheduleDayLabel(for: calendar.date(byAdding: .day, value: 4, to: now)!, now: now), "Friday 30 October")
    }

    func testOwnerWorkspaceHasNoPlaceholderTiles() {
        let features = FeatureAvailability(
            invoicesEnabled: true,
            employeesEnabled: true,
            timeOffEnabled: true,
            marketingEnabled: true,
            vaultEnabled: true,
            storeEnabled: false,
            leaderboardsEnabled: true
        )
        let ownerModules = NativeWorkspaceFactory.snapshot(for: .owner, features: features).modules.map(\.id)
        XCTAssertFalse(ownerModules.contains("employees"), "the Employees tile only ever opened an empty page")
        let teacherModules = NativeWorkspaceFactory.snapshot(for: .teacher, features: features).modules.map(\.id)
        XCTAssertFalse(teacherModules.contains("teacher-timeoff"), "the Time Off tile only ever opened an empty page")
    }
}

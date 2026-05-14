import XCTest
@testable import CurrentNativeFoundation

final class FeatureAvailabilityTests: XCTestCase {
    func testDecodesLegacyPayloadWithNewFlagsDefaultedOn() throws {
        let data = """
        {
          "invoicesEnabled": true,
          "employeesEnabled": false,
          "timeOffEnabled": true,
          "marketingEnabled": true,
          "vaultEnabled": true,
          "storeEnabled": false,
          "leaderboardsEnabled": true
        }
        """.data(using: .utf8)!

        let features = try JSONDecoder().decode(FeatureAvailability.self, from: data)

        XCTAssertTrue(features.inboxEnabled)
        XCTAssertTrue(features.reportsEnabled)
        XCTAssertTrue(features.classFlowsEnabled)
        XCTAssertTrue(features.communityEnabled)
        XCTAssertTrue(features.socialEnabled)
        XCTAssertTrue(features.formsEnabled)
        XCTAssertTrue(features.teacherInboxEnabled)
        XCTAssertTrue(features.teacherReportsEnabled)
    }

    func testRoleWorkspaceHidesDisabledTabs() {
        let features = FeatureAvailability(
            invoicesEnabled: true,
            employeesEnabled: false,
            timeOffEnabled: true,
            marketingEnabled: true,
            inboxEnabled: false,
            reportsEnabled: false,
            classFlowsEnabled: false,
            communityEnabled: false,
            vaultEnabled: false,
            storeEnabled: false,
            leaderboardsEnabled: false,
            socialEnabled: false,
            formsEnabled: true,
            teacherInboxEnabled: false,
            teacherReportsEnabled: false
        )

        XCTAssertEqual(RoleWorkspaceFactory.make(role: .owner, features: features).tabs, [.schedule, .workspace, .profile])
        XCTAssertEqual(RoleWorkspaceFactory.make(role: .teacher, features: features).tabs, [.schedule, .workspace, .profile])
        XCTAssertEqual(RoleWorkspaceFactory.make(role: .client, features: features).tabs, [.bookings, .plans, .profile])
    }

    func testAppLinksDecodeLegacyPayloadWithOptionalDeletionUrl() throws {
        let data = """
        {
          "bookingUrl": "https://www.thecurrent.app/zenith",
          "accountUrl": "https://www.thecurrent.app/zenith/account",
          "embedUrl": "https://www.thecurrent.app/zenith/embed"
        }
        """.data(using: .utf8)!

        let links = try JSONDecoder().decode(AppLinks.self, from: data)

        XCTAssertEqual(links.accountUrl, "https://www.thecurrent.app/zenith/account")
        XCTAssertNil(links.accountDeletionUrl)
    }

    func testAppLinksDecodeDeletionUrlWhenProvided() throws {
        let data = """
        {
          "bookingUrl": "https://www.thecurrent.app/zenith",
          "accountUrl": "https://www.thecurrent.app/zenith/account",
          "accountDeletionUrl": "https://www.thecurrent.app/zenith/account?source=mobile&intent=deletion-request",
          "embedUrl": "https://www.thecurrent.app/zenith/embed"
        }
        """.data(using: .utf8)!

        let links = try JSONDecoder().decode(AppLinks.self, from: data)

        XCTAssertEqual(links.accountDeletionUrl, "https://www.thecurrent.app/zenith/account?source=mobile&intent=deletion-request")
    }
}

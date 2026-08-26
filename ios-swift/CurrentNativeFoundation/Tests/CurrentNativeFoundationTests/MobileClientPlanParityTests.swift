import XCTest
@testable import CurrentNativeFoundation

final class MobileClientPlanParityTests: XCTestCase {
    func testCurrentMembershipProjectionDecodesAndMapsToPlansScreen() throws {
        let response = try JSONDecoder().decode(
            MobileClientPlansResponse.self,
            from: Data(
                """
                {
                  "role": "CLIENT",
                  "studio": {
                    "id": "studio",
                    "name": "Riverflow",
                    "subdomain": "riverflow",
                    "primaryColor": "#7E8B6A",
                    "currency": "EUR"
                  },
                  "creditSnapshot": {
                    "status": "AVAILABLE",
                    "totalUsableCredits": 7,
                    "locationScoped": false,
                    "locations": [],
                    "calculatedAt": "2026-08-10T00:00:00.000Z"
                  },
                  "plans": [
                    {
                      "id": "membership-current",
                      "kind": "MEMBERSHIP",
                      "status": "active",
                      "title": "Four Classes Monthly",
                      "description": "Monthly membership",
                      "autoRenew": true,
                      "creditsPerRenewal": null,
                      "creditsPerInterval": 4,
                      "creditsUsedInInterval": 1,
                      "remainingCredits": 4,
                      "currentIntervalBonusCredits": 1,
                      "currentIntervalCreditAllowance": 5,
                      "pricePerCycle": 72,
                      "currency": "eur",
                      "billingInterval": "month",
                      "billingIntervalCount": 1,
                      "currentIntervalStart": "2026-08-01T00:00:00.000Z",
                      "currentIntervalEnd": "2026-09-01T00:00:00.000Z",
                      "nextChargeAt": "2026-09-01T00:00:00.000Z",
                      "failedBillingAt": null,
                      "billingFailureMessage": null,
                      "classTypeName": null,
                      "teacherName": null,
                      "locationName": "Bellewstown",
                      "cancelledAt": null,
                      "updatedAt": "2026-08-10T00:00:00.000Z"
                    },
                    {
                      "id": "membership-overdue",
                      "kind": "MEMBERSHIP",
                      "status": "active",
                      "title": "Legacy Membership",
                      "description": null,
                      "autoRenew": true,
                      "creditsPerRenewal": null,
                      "creditsPerInterval": 8,
                      "creditsUsedInInterval": 8,
                      "remainingCredits": 0,
                      "currentIntervalBonusCredits": 0,
                      "currentIntervalCreditAllowance": 8,
                      "pricePerCycle": 120,
                      "currency": "eur",
                      "billingInterval": "month",
                      "billingIntervalCount": 1,
                      "currentIntervalStart": "2026-07-01T00:00:00.000Z",
                      "currentIntervalEnd": "2026-08-01T00:00:00.000Z",
                      "nextChargeAt": "2026-08-01T00:00:00.000Z",
                      "failedBillingAt": "2026-08-01T00:00:00.000Z",
                      "billingFailureMessage": "The saved payment method needs attention.",
                      "classTypeName": null,
                      "teacherName": null,
                      "locationName": "Bellewstown",
                      "cancelledAt": null,
                      "updatedAt": "2026-08-10T00:00:00.000Z"
                    }
                  ]
                }
                """.utf8
            )
        )

        XCTAssertEqual(response.plans[0].remainingCredits, 4)
        XCTAssertEqual(response.plans[0].currentIntervalCreditAllowance, 5)
        XCTAssertEqual(response.plans[0].currentIntervalBonusCredits, 1)

        let snapshot = NativeLiveMapper.clientPlans(from: response)
        XCTAssertEqual(snapshot.creditSummary, "7 credits available")
        XCTAssertEqual(snapshot.statusSummary, "2 active plans • 1 payment issue")
        XCTAssertEqual(snapshot.plans[0].scheduleLabel, "Renews every month")
        XCTAssertEqual(snapshot.plans[0].teacherName, "4 of 5 credits remaining")
        XCTAssertEqual(snapshot.plans[0].actionKind, .cancel)
        XCTAssertEqual(snapshot.plans[1].tone, .warning)
        XCTAssertEqual(snapshot.plans[1].scheduleLabel, "Payment needs attention")
        XCTAssertEqual(
            snapshot.plans[1].bookingActionDescription,
            "The saved payment method needs attention."
        )
    }

    func testCreditsRemainVisibleWithoutAnActiveMembership() throws {
        let response = try JSONDecoder().decode(
            MobileClientPlansResponse.self,
            from: Data(
                """
                {
                  "role": "CLIENT",
                  "studio": {
                    "id": "studio",
                    "name": "Reformed Pilates",
                    "subdomain": "reformed",
                    "primaryColor": "#111111",
                    "currency": "EUR"
                  },
                  "creditSnapshot": {
                    "status": "AVAILABLE",
                    "totalUsableCredits": 3,
                    "locationScoped": true,
                    "locations": [
                      { "locationId": "donegal", "locationName": "Donegal", "usableCredits": 3 },
                      { "locationId": "enniskillen", "locationName": "Enniskillen", "usableCredits": 0 }
                    ],
                    "calculatedAt": "2026-08-10T00:00:00.000Z"
                  },
                  "plans": []
                }
                """.utf8
            )
        )

        let snapshot = NativeLiveMapper.clientPlans(from: response)
        XCTAssertEqual(
            snapshot.creditSummary,
            "3 credits available • Donegal: 3 • Enniskillen: 0"
        )
        XCTAssertEqual(snapshot.statusSummary, "0 active plans")
        XCTAssertTrue(snapshot.plans.isEmpty)
    }

    func testOlderPlanPayloadStillDecodesWithoutProjectionFields() throws {
        let response = try JSONDecoder().decode(
            MobileClientPlansResponse.self,
            from: Data(
                """
                {
                  "role": "CLIENT",
                  "studio": {
                    "id": "studio",
                    "name": "Reformed Pilates",
                    "subdomain": "reformed",
                    "primaryColor": "#111111",
                    "currency": "EUR"
                  },
                  "plans": [{
                    "id": "legacy-pack",
                    "kind": "PACK",
                    "status": "cancelled",
                    "title": "Ten Class Pack",
                    "description": null,
                    "autoRenew": false,
                    "creditsPerRenewal": 10,
                    "pricePerCycle": 150,
                    "currency": "eur",
                    "nextChargeAt": null,
                    "classTypeName": null,
                    "teacherName": null,
                    "locationName": "Studio",
                    "cancelledAt": "2026-07-01T00:00:00.000Z",
                    "updatedAt": "2026-07-01T00:00:00.000Z"
                  }]
                }
                """.utf8
            )
        )

        let snapshot = NativeLiveMapper.clientPlans(from: response)
        XCTAssertEqual(snapshot.plans[0].teacherName, "10 credits / cycle")
        XCTAssertEqual(snapshot.plans[0].actionLabel, "Cancelled")
        XCTAssertNil(snapshot.plans[0].actionKind)
    }
}

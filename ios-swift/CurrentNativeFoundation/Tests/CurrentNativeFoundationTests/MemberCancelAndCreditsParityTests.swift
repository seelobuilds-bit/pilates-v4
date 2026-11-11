import XCTest
@testable import CurrentNativeFoundation

/// The iPhone app must behave like the Android app here:
/// - it asks before cancelling a booking or a plan, with the same wording;
/// - it hides "Get class credits" when the studio has switched off buying credits on their own.
final class MemberCancelAndCreditsParityTests: XCTestCase {
    private func androidSource(_ relativePath: String) throws -> String {
        // Tests/CurrentNativeFoundationTests/<this file> -> repository root is five folders up.
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        return try String(contentsOf: root.appendingPathComponent(relativePath), encoding: .utf8)
    }

    func testCancelWordingMatchesTheAndroidApp() throws {
        let bookings = try androidSource("mobile/src/components/client-bookings.tsx")
        XCTAssertTrue(bookings.contains("\"\(NativeCancellationCopy.bookingTitle)\""))
        XCTAssertTrue(bookings.contains(NativeCancellationCopy.bookingMessage))
        XCTAssertTrue(bookings.contains("\"\(NativeCancellationCopy.keepBooking)\""))
        XCTAssertTrue(bookings.contains("\"\(NativeCancellationCopy.confirmBooking)\""))

        let plans = try androidSource("mobile/src/components/client-plans.tsx")
        XCTAssertTrue(plans.contains("\"\(NativeCancellationCopy.planTitle)\""))
        XCTAssertTrue(plans.contains("\"\(NativeCancellationCopy.keepPlan)\""))
        XCTAssertTrue(plans.contains("\"\(NativeCancellationCopy.confirmPlan)\""))

        let planCopy = try androidSource("mobile/src/lib/client-plans.ts")
        XCTAssertTrue(planCopy.contains(NativeCancellationCopy.planMessage(kind: "MEMBERSHIP")))
        XCTAssertTrue(planCopy.contains(NativeCancellationCopy.planMessage(kind: "PACK")))
        XCTAssertEqual(
            NativeCancellationCopy.planMessage(kind: "weekly"),
            NativeCancellationCopy.planMessage(kind: "MEMBERSHIP")
        )
    }

    func testPlanCardsCarryTheWarningShownBeforeCancelling() throws {
        func plan(id: String, kind: String) -> String {
            """
            {
              "id": "\(id)", "kind": "\(kind)", "status": "active", "title": "Plan", "description": null,
              "autoRenew": true, "creditsPerRenewal": 10, "pricePerCycle": 150, "currency": "eur",
              "nextChargeAt": null, "classTypeName": null, "teacherName": null, "locationName": "Studio",
              "cancelledAt": null, "updatedAt": "2026-07-01T00:00:00.000Z"
            }
            """
        }
        let response = try JSONDecoder().decode(
            MobileClientPlansResponse.self,
            from: Data(
                """
                {
                  "role": "CLIENT",
                  "studio": { "id": "studio", "name": "Reformed Pilates", "subdomain": "reformed", "primaryColor": "#111111", "currency": "EUR" },
                  "plans": [\(plan(id: "m", kind: "MEMBERSHIP")), \(plan(id: "p", kind: "PACK"))]
                }
                """.utf8
            )
        )

        let snapshot = NativeLiveMapper.clientPlans(from: response)
        XCTAssertEqual(snapshot.plans[0].actionKind, .cancel)
        XCTAssertEqual(
            snapshot.plans[0].cancelConfirmationMessage,
            "This keeps the current billing period active, then stops future membership charges."
        )
        XCTAssertEqual(
            snapshot.plans[1].cancelConfirmationMessage,
            "This stops future pack renewals. Any credits already on your account stay available."
        )
    }

    #if canImport(SwiftUI)
    func testGetClassCreditsIsHiddenWhenTheStudioSwitchesOffBuyingCredits() {
        let option = MobileBookingOption(
            id: "pack", bookingType: "pack", offerId: "offer", label: "5 classes", description: "",
            price: 80, currency: "eur", credits: 5, recurring: false, autoRenewAvailable: false, isDefault: true
        )
        let offer = NativeBookingOffer(
            id: "offer-1", option: option, locationId: "loc-1", locationName: "Studio",
            classTypeId: "class", classTypeName: "Reformer"
        )
        func snapshot(buyCreditsOnlyEnabled: Bool?) -> ClientBookingsSnapshot {
            ClientBookingsSnapshot(
                creditSummary: "",
                availableOffers: [offer],
                upcoming: [],
                bookNext: [],
                bookingSettings: MobileBookingSettings(
                    defaultPublicView: nil,
                    publicViewToggleEnabled: nil,
                    buyCreditsOnlyEnabled: buyCreditsOnlyEnabled
                )
            )
        }

        XCTAssertEqual(ClientBookingsRootScreen.visibleOffers(in: snapshot(buyCreditsOnlyEnabled: true), locationID: "loc-1"), [offer])
        // Older servers do not send the switch: keep showing offers.
        XCTAssertEqual(ClientBookingsRootScreen.visibleOffers(in: snapshot(buyCreditsOnlyEnabled: nil), locationID: "loc-1"), [offer])
        XCTAssertTrue(ClientBookingsRootScreen.visibleOffers(in: snapshot(buyCreditsOnlyEnabled: false), locationID: "loc-1").isEmpty)
        XCTAssertTrue(ClientBookingsRootScreen.visibleOffers(in: snapshot(buyCreditsOnlyEnabled: true), locationID: nil).isEmpty)
        XCTAssertTrue(ClientBookingsRootScreen.visibleOffers(in: snapshot(buyCreditsOnlyEnabled: true), locationID: "other").isEmpty)
    }
    #endif
}

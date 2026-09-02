import XCTest
@testable import CurrentNativeFoundation

#if canImport(SwiftUI)
@MainActor
final class NativeBookingCopyTests: XCTestCase {
    func testMembershipExplainsImmediateCreditUseAndRemainingBalance() {
        let option = MobileBookingOption(
            id: "recurring:four",
            bookingType: "recurring",
            offerId: "four",
            label: "Four Classes Monthly",
            description: "Four credits each month",
            price: 72,
            currency: "EUR",
            credits: 4,
            recurring: true,
            autoRenewAvailable: false,
            isDefault: true
        )

        XCTAssertEqual(
            NativeBookingOptionsSheet.bookingImpactLabel(option),
            "1 credit books this class now. 3 credits remain for this billing period."
        )
    }

    func testPackExplainsImmediateCreditUseAndFutureBalance() {
        let option = MobileBookingOption(
            id: "pack:ten",
            bookingType: "pack",
            offerId: "ten",
            label: "Ten Class Pack",
            description: "Ten flexible credits",
            price: 150,
            currency: "EUR",
            credits: 10,
            recurring: false,
            autoRenewAvailable: false,
            isDefault: false
        )

        XCTAssertEqual(
            NativeBookingOptionsSheet.bookingImpactLabel(option),
            "1 credit books this class now. 9 credits remain for future bookings."
        )
    }
}
#endif

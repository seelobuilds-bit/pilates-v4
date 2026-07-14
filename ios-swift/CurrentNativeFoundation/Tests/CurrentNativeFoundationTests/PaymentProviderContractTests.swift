import XCTest
@testable import CurrentNativeFoundation

final class PaymentProviderContractTests: XCTestCase {
    private func decodeSheet(provider: String?) throws -> MobileBookingPaymentSheet {
        var payload: [String: Any] = [
            "paymentId": "payment_local_1",
            "publishableKey": "public_key",
            "merchantDisplayName": "Test Studio",
            "amount": 1_000,
            "currency": "GBP",
            "paymentIntentClientSecret": "pi_test_secret",
            "paymentIntentId": "pi_test",
            "clientSecret": "ps_test_secret",
            "paymentSessionId": "ps_test",
        ]
        if let provider {
            payload["provider"] = provider
        }
        return try JSONDecoder().decode(
            MobileBookingPaymentSheet.self,
            from: JSONSerialization.data(withJSONObject: payload)
        )
    }

    func testExplicitProvidersSelectOnlyTheirOwnReferences() throws {
        let ryft = try decodeSheet(provider: "ryft")
        XCTAssertEqual(ryft.normalizedProvider, "RYFT")
        XCTAssertEqual(ryft.effectiveClientSecret, "ps_test_secret")
        XCTAssertEqual(ryft.effectiveProviderPaymentId, "ps_test")

        let stripe = try decodeSheet(provider: "STRIPE")
        XCTAssertEqual(stripe.normalizedProvider, "STRIPE")
        XCTAssertEqual(stripe.effectiveClientSecret, "pi_test_secret")
        XCTAssertEqual(stripe.effectiveProviderPaymentId, "pi_test")
    }

    func testMissingOrUnknownProviderFailsClosed() throws {
        for sheet in [
            try decodeSheet(provider: nil),
            try decodeSheet(provider: "unknown"),
        ] {
            XCTAssertNil(sheet.normalizedProvider)
            XCTAssertNil(sheet.effectiveClientSecret)
            XCTAssertNil(sheet.effectiveProviderPaymentId)
        }
    }
}

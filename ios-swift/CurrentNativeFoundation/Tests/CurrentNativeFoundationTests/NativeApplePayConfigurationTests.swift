import XCTest
@testable import CurrentNativeFoundation

final class NativeApplePayConfigurationTests: XCTestCase {
    func testCountryCodeFollowsServerLockedCheckoutCurrency() {
        let configuration = NativeApplePayConfiguration(
            merchantIdentifier: "merchant.com.reformedpilates.app",
            countryCodesByCurrency: ["EUR": "IE", "GBP": "GB"]
        )

        XCTAssertEqual(configuration.countryCode(forCurrency: "eur"), "IE")
        XCTAssertEqual(configuration.countryCode(forCurrency: "GBP"), "GB")
        XCTAssertNil(configuration.countryCode(forCurrency: "USD"))
    }

    func testConfigurationNormalizesCountryAndCurrencyCodes() {
        let configuration = NativeApplePayConfiguration(
            merchantIdentifier: "merchant.com.riverflowpilates.app",
            countryCodesByCurrency: ["eur": "ie"]
        )

        XCTAssertEqual(configuration.countryCodesByCurrency, ["EUR": "IE"])
    }
}

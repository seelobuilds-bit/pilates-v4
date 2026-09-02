import Foundation

public struct NativeApplePayConfiguration: Sendable, Equatable {
    public let merchantIdentifier: String
    public let countryCodesByCurrency: [String: String]

    public init(
        merchantIdentifier: String,
        countryCodesByCurrency: [String: String]
    ) {
        self.merchantIdentifier = merchantIdentifier
        self.countryCodesByCurrency = Dictionary(
            uniqueKeysWithValues: countryCodesByCurrency.map {
                ($0.key.uppercased(), $0.value.uppercased())
            }
        )
    }

    public func countryCode(forCurrency currency: String) -> String? {
        countryCodesByCurrency[currency.uppercased()]
    }
}

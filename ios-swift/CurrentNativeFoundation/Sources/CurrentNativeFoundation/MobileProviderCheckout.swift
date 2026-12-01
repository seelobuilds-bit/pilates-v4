import Foundation

public struct MobileProviderCheckoutEnvelope: Decodable, Sendable, Identifiable {
    public struct Amount: Decodable, Sendable {
        public let minor: Int
        public let currency: String
    }

    public struct Presentation: Decodable, Sendable {
        public let kind: String
        public let url: String?
        public let expiresAt: String?
        public let clientSecret: String?
        public let customerId: String?
        public let ephemeralKeySecret: String?
        public let customerSessionClientSecret: String?
        public let publishableKey: String?
        public let stripeAccountId: String?
        public let merchantDisplayName: String?
        public let returnUrl: String?
    }

    public let version: Int
    public let checkoutId: String
    public let provider: String
    public let purpose: String
    public let status: String
    public let amount: Amount?
    public let presentation: Presentation?
    public let presentUrl: String?
    public let statusUrl: String
    public let completeUrl: String
    public let cancelUrl: String?

    public var id: String { checkoutId }

    public func validatedHostedURLForBooking() throws -> URL? {
        try validatedHostedURL(allowedPurpose: "BOOKING")
    }

    public func validatedHostedURLForCreditPurchase() throws -> URL? {
        try validatedHostedURL(allowedPurpose: "CREDIT_PURCHASE")
    }

    public func validatedInAppURLForBooking() throws -> URL? {
        try validatedInAppURL(allowedPurpose: "BOOKING")
    }

    public func validatedInAppURLForCreditPurchase() throws -> URL? {
        try validatedInAppURL(allowedPurpose: "CREDIT_PURCHASE")
    }

    /// A gift voucher bought in the app (the booking page's "As a gift" purchase).
    public func validatedInAppURLForGiftPurchase() throws -> URL? {
        try validatedInAppURL(allowedPurpose: "GIFT_CREDIT_PURCHASE")
    }

    private func validatedInAppURL(allowedPurpose: String) throws -> URL? {
        guard version == 1, purpose == allowedPurpose, Self.isValidCheckoutID(checkoutId) else {
            throw MobileCheckoutValidationError.unsupportedEnvelope
        }
        guard let presentation else {
            if status == "REQUIRES_ACTION" {
                throw MobileCheckoutValidationError.unsupportedPresentation
            }
            return nil
        }
        if presentation.kind == "HOSTED_REDIRECT" {
            return try validatedSecureCheckoutURL(presentation.url)
        }
        guard presentation.kind == "EMBEDDED_WEB" else {
            throw MobileCheckoutValidationError.unsupportedPresentation
        }
        let page = try validatedSecureCheckoutURL(presentUrl)
        let status = try validatedSecureCheckoutURL(statusUrl)
        guard page.originMatches(status) else {
            throw MobileCheckoutValidationError.insecureURL
        }
        return page
    }

    private func validatedHostedURL(allowedPurpose: String) throws -> URL? {
        guard version == 1, purpose == allowedPurpose, Self.isValidCheckoutID(checkoutId) else {
            throw MobileCheckoutValidationError.unsupportedEnvelope
        }
        let supportedStatuses = [
            "REQUIRES_ACTION",
            "PROCESSING",
            "SUCCEEDED",
            "FAILED",
            "CANCELED",
            "MANUAL_REVIEW",
        ]
        guard supportedStatuses.contains(status) else {
            throw MobileCheckoutValidationError.unsupportedEnvelope
        }
        guard let presentation else {
            if status == "REQUIRES_ACTION" {
                throw MobileCheckoutValidationError.unsupportedPresentation
            }
            return nil
        }
        guard presentation.kind == "HOSTED_REDIRECT" else {
            throw MobileCheckoutValidationError.unsupportedPresentation
        }
        return try validatedSecureCheckoutURL(presentation.url)
    }

    public func nativeStripePaymentSheetForBooking(paymentId: String?) throws -> MobileBookingPaymentSheet {
        try nativeStripePaymentSheet(paymentId: paymentId, allowedPurpose: "BOOKING")
    }

    public func nativeStripePaymentSheetForCreditPurchase(paymentId: String?) throws -> MobileBookingPaymentSheet {
        try nativeStripePaymentSheet(paymentId: paymentId, allowedPurpose: "CREDIT_PURCHASE")
    }

    public func nativeStripePaymentSheetForGiftPurchase(paymentId: String?) throws -> MobileBookingPaymentSheet {
        try nativeStripePaymentSheet(paymentId: paymentId, allowedPurpose: "GIFT_CREDIT_PURCHASE")
    }

    private func nativeStripePaymentSheet(
        paymentId: String?,
        allowedPurpose: String
    ) throws -> MobileBookingPaymentSheet {
        guard
            version == 1,
            provider == "STRIPE",
            purpose == allowedPurpose,
            status == "REQUIRES_ACTION",
            Self.isValidCheckoutID(checkoutId),
            let presentation,
            presentation.kind == "NATIVE_STRIPE",
            let clientSecret = presentation.clientSecret,
            !clientSecret.isEmpty,
            let publishableKey = presentation.publishableKey,
            !publishableKey.isEmpty,
            let merchantDisplayName = presentation.merchantDisplayName,
            !merchantDisplayName.isEmpty,
            let amount,
            let paymentId,
            !paymentId.isEmpty
        else {
            throw MobileCheckoutValidationError.unsupportedPresentation
        }
        return MobileBookingPaymentSheet(
            paymentIntentClientSecret: clientSecret,
            paymentIntentId: checkoutId,
            paymentId: paymentId,
            customerId: presentation.customerId,
            customerEphemeralKeySecret: presentation.ephemeralKeySecret,
            customerSessionClientSecret: presentation.customerSessionClientSecret,
            publishableKey: publishableKey,
            merchantDisplayName: merchantDisplayName,
            connectedAccountId: presentation.stripeAccountId ?? "",
            amount: amount.minor,
            currency: amount.currency,
            returnUrl: presentation.returnUrl,
            checkoutId: checkoutId
        )
    }

    private static func isValidCheckoutID(_ value: String) -> Bool {
        value.range(
            of: "^[A-Za-z0-9_-]{8,200}$",
            options: .regularExpression
        ) != nil
    }
}

public struct MobileProviderCheckoutCompletion: Decodable, Sendable {
    public let success: Bool
    public let status: String
    public let paymentId: String
    public let bookingId: String?
    public let bookingIds: [String]?
    public let replay: Bool?
    public let message: String?
}

public enum MobileCheckoutValidationError: LocalizedError, Equatable {
    case unsupportedEnvelope
    case unsupportedPresentation
    case insecureURL
    case missingWebCheckout

    public var errorDescription: String? {
        switch self {
        case .unsupportedEnvelope:
            "The studio returned an unsupported payment checkout."
        case .unsupportedPresentation:
            "This payment provider cannot be presented safely in the current app."
        case .insecureURL:
            "The payment checkout link is not secure."
        case .missingWebCheckout:
            "The studio did not return a web checkout link."
        }
    }
}

public func validatedSecureCheckoutURL(_ value: String?) throws -> URL {
    guard let value, let url = URL(string: value), !value.isEmpty else {
        throw MobileCheckoutValidationError.missingWebCheckout
    }
    guard
        url.scheme?.lowercased() == "https",
        url.host != nil,
        url.user == nil,
        url.password == nil
    else {
        throw MobileCheckoutValidationError.insecureURL
    }
    return url
}

private extension URL {
    func originMatches(_ other: URL) -> Bool {
        scheme?.lowercased() == other.scheme?.lowercased() &&
        host?.lowercased() == other.host?.lowercased() &&
        port == other.port
    }
}

@MainActor
public protocol MobileBookingAttemptStoring: AnyObject {
    func attemptID(for classSessionID: String) -> String
    func clearAttemptID(for classSessionID: String)
}

@MainActor
public final class MobileBookingAttemptStore: MobileBookingAttemptStoring {
    private static let keyPrefix = "current.native.booking-payment-attempt.v1."
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func attemptID(for classSessionID: String) -> String {
        let key = Self.keyPrefix + classSessionID
        if
            let existing = defaults.string(forKey: key),
            existing.range(
                of: "^[A-Za-z0-9_-]{8,100}$",
                options: .regularExpression
            ) != nil
        {
            return existing
        }
        let created = "mobile_" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        defaults.set(created, forKey: key)
        return created
    }

    public func clearAttemptID(for classSessionID: String) {
        defaults.removeObject(forKey: Self.keyPrefix + classSessionID)
    }
}

import Foundation
import XCTest
@testable import CurrentNativeFoundation

/// Buying a gift voucher in the new member look: what is offered, when Pay is ready, and that the
/// payment goes through the Shop's own purchase path to the booking page's own gift route.
final class MemberGiftVoucherTests: XCTestCase {
    override func tearDown() {
        GiftStubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private let gifts = MobileInAppGiftVouchers(inApp: true, singleCredits: true, classPacks: true, personalMessage: true, claimExpiresAfterDays: nil)

    private func offer(_ id: String, _ bookingType: String, credits: Int = 1, price: Double = 20, location: String = "Dublin") -> NativeBookingOffer {
        NativeBookingOffer(
            id: id,
            option: MobileBookingOption(
                id: id, bookingType: bookingType, offerId: id, label: id, description: "",
                price: price, currency: "EUR", credits: credits, recurring: bookingType == "recurring",
                autoRenewAvailable: bookingType == "pack", isDefault: false
            ),
            locationId: location.lowercased(), locationName: location,
            classTypeId: "reformer", classTypeName: "Reformer"
        )
    }

    private func snapshot(_ settings: MobileBookingSettings?, offers: [NativeBookingOffer]) -> ClientBookingsSnapshot {
        ClientBookingsSnapshot(creditSummary: "", availableOffers: offers, upcoming: [], bookNext: [], bookingSettings: settings)
    }

    func testInAppGiftsOnlyWhenTheServerOffersThem() {
        let offers = [offer("member", "recurring"), offer("intro", "intro"), offer("ten", "pack", credits: 10, price: 150), offer("one", "single")]
        var older = MobileBookingSettings(defaultPublicView: nil, publicViewToggleEnabled: nil, buyCreditsOnlyEnabled: true)
        older.giftVouchersEnabled = true
        XCTAssertNil(MemberGiftLogic.settings(in: snapshot(older, offers: offers)), "older server: keep opening the booking page")
        XCTAssertTrue(MemberGiftLogic.giftableOffers(in: snapshot(older, offers: offers)).isEmpty)

        var newer = older
        newer.inAppGiftVouchers = gifts
        XCTAssertEqual(MemberGiftLogic.giftableOffers(in: snapshot(newer, offers: offers)).map(\.id), ["one", "ten"])

        newer.inAppGiftVouchers = MobileInAppGiftVouchers(inApp: true, singleCredits: false, classPacks: true, personalMessage: false)
        XCTAssertEqual(MemberGiftLogic.giftableOffers(in: snapshot(newer, offers: offers)).map(\.id), ["ten"])

        newer.giftVouchersEnabled = false
        XCTAssertTrue(MemberGiftLogic.giftableOffers(in: snapshot(newer, offers: offers)).isEmpty)
    }

    func testRecipientMustBeCompleteBeforeTheSummary() {
        let ok = MobileGiftRecipient(firstName: " Jane ", lastName: "Doe", email: " Jane@Example.com ", message: "  Happy birthday ")
        XCTAssertNil(MemberGiftLogic.problem(ok, allowMessage: true))
        XCTAssertEqual(
            MemberGiftLogic.cleaned(ok, allowMessage: true),
            MobileGiftRecipient(firstName: "Jane", lastName: "Doe", email: "jane@example.com", message: "Happy birthday")
        )
        XCTAssertEqual(MemberGiftLogic.cleaned(ok, allowMessage: false).message, "")
        XCTAssertEqual(MemberGiftLogic.problem(MobileGiftRecipient(firstName: " ", lastName: "Doe", email: "a@b.co", message: ""), allowMessage: true), "Add their first name.")
        XCTAssertEqual(MemberGiftLogic.problem(MobileGiftRecipient(firstName: "Jane", lastName: "", email: "a@b.co", message: ""), allowMessage: true), "Add their last name.")
        XCTAssertEqual(MemberGiftLogic.problem(MobileGiftRecipient(firstName: "Jane", lastName: "Doe", email: "jane@", message: ""), allowMessage: true), "Add a valid email address for them.")
        XCTAssertNotNil(MemberGiftLogic.problem(ok, allowMessage: true, ownEmail: "JANE@example.com"))
        XCTAssertNotNil(MemberGiftLogic.problem(MobileGiftRecipient(firstName: "Jane", lastName: "Doe", email: "a@b.co", message: String(repeating: "x", count: 501)), allowMessage: true))
        XCTAssertEqual(MemberGiftLogic.claimWindowText(90), "They have 90 days to claim it.")
        XCTAssertNil(MemberGiftLogic.claimWindowText(nil))
    }

    func testAttemptKeyIsStablePerGiftAndRecipient() {
        let who = MobileGiftRecipient(firstName: "Jane", lastName: "Doe", email: "jane@example.com", message: "")
        let key = MemberGiftLogic.attemptKey(offerID: "ten", recipient: who)
        XCTAssertTrue(key.hasPrefix("gift-purchase:ten:"))
        XCTAssertEqual(MemberGiftLogic.attemptKey(offerID: "ten", recipient: who), key)
        XCTAssertNotEqual(MemberGiftLogic.attemptKey(offerID: "ten", recipient: MobileGiftRecipient(firstName: "Jane", lastName: "Doe", email: "sam@example.com", message: "")), key)
        XCTAssertNotEqual(MemberGiftLogic.attemptKey(offerID: "one", recipient: who), key)
        XCTAssertNotEqual(key, "credit-purchase:ten", "a gift never shares a pack's attempt")
    }

    @MainActor
    func testGiftPaysThroughTheBookingPageGiftRouteAndConfirms() async throws {
        let suiteName = "MemberGiftVoucherTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let attemptStore = MobileBookingAttemptStore(defaults: defaults)
        let who = MobileGiftRecipient(firstName: "Jane", lastName: "Doe", email: "jane@example.com", message: "Enjoy")
        let gift = offer("ten", "pack", credits: 10, price: 150)
        let attemptKey = MemberGiftLogic.attemptKey(offerID: gift.id, recipient: who)
        let attempt = attemptStore.attemptID(for: attemptKey)

        var purchaseBody: [String: Any]?
        var confirmBody: [String: Any]?
        GiftStubURLProtocol.requestHandler = { request in
            switch request.url?.path {
            case "/api/booking/reformed/create-credit-purchase-intent":
                purchaseBody = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as? [String: Any]
                return Self.response(for: request, json: """
                { "checkout": \(Self.checkoutJSON(purpose: "GIFT_CREDIT_PURCHASE")), "paymentId": "payment_gift_1", "purchaseFor": "gift" }
                """)
            case "/api/booking/reformed/confirm-credit-purchase":
                confirmBody = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as? [String: Any]
                return Self.response(for: request, json: """
                { "success": true, "kind": "giftPurchase", "creditsPurchased": 10, "offerLabel": "ten", "recipientEmail": "jane@example.com", "delivered": true }
                """)
            default:
                return Self.response(for: request, json: Self.emptyScheduleJSON)
            }
        }
        let store = ClientBookingsStore(
            baseURL: URL(string: "https://api.example.test")!,
            token: "member-token",
            client: makeClient(),
            attemptStore: attemptStore,
            providerPollAttempts: 1,
            providerPollDelay: {}
        )

        let finished = await store.purchaseCredits(offer: gift, studioSubdomain: "reformed", gift: who)
        XCTAssertFalse(finished, "the secure payment page opens first")
        XCTAssertNil(store.errorMessage)
        XCTAssertEqual(try store.pendingProviderCheckout?.validatedInAppURLForGiftPurchase()?.absoluteString, "https://pay.example.test/gift")
        XCTAssertThrowsError(try store.pendingProviderCheckout?.validatedInAppURLForCreditPurchase(), "a gift checkout is never treated as a pack")

        XCTAssertEqual(purchaseBody?["purchaseFor"] as? String, "gift")
        XCTAssertEqual(purchaseBody?["purchaseAttemptId"] as? String, attempt)
        XCTAssertEqual(purchaseBody?["autoRenew"] as? Bool, false)
        XCTAssertEqual(purchaseBody?["bookingType"] as? String, "pack")
        XCTAssertEqual(purchaseBody?["offerId"] as? String, "ten")
        XCTAssertNil(purchaseBody?["customerSavedMethodConsent"], "a gift never saves the buyer's card")
        XCTAssertNil(purchaseBody?["recurringConsent"])
        let recipient = purchaseBody?["giftRecipient"] as? [String: String]
        XCTAssertEqual(recipient, ["firstName": "Jane", "lastName": "Doe", "email": "jane@example.com", "message": "Enjoy"])

        let confirmed = await store.confirmCreditProviderCheckout(offerID: gift.id, studioSubdomain: "reformed")
        XCTAssertTrue(confirmed)
        XCTAssertEqual(confirmBody?["checkoutId"] as? String, "checkout_gift_123")
        XCTAssertEqual(store.lastGiftDelivered, true)
        XCTAssertNotEqual(attemptStore.attemptID(for: attemptKey), attempt, "the paid gift's attempt is cleared")
    }

    func testSelfPurchaseBodyIsUnchanged() async throws {
        var body: [String: Any]?
        GiftStubURLProtocol.requestHandler = { request in
            body = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as? [String: Any]
            return Self.response(for: request, json: #"{ "checkout": \#(Self.checkoutJSON(purpose: "CREDIT_PURCHASE")), "paymentId": "p" }"#)
        }
        let pack = offer("ten", "pack", credits: 10, price: 150)
        _ = try await makeClient().purchaseCredits(
            baseURL: URL(string: "https://api.example.test")!, bearerToken: "t", studioSubdomain: "reformed",
            locationId: pack.locationId, classTypeId: pack.classTypeId, option: pack.option,
            purchaseAttemptId: "mobile_attempt_1234567890", autoRenew: false, savePaymentMethod: false,
            recurringConsentAccepted: false, nativeReturnUrl: nil
        )
        XCTAssertEqual(body?["purchaseFor"] as? String, "self")
        XCTAssertNil(body?["giftRecipient"])
        XCTAssertNil(body?["specialOfferToken"], "a Shop purchase never carries an offer token")
        XCTAssertNil(body?["promotionCode"])
    }

    // The native offer screen (Dec 2026): the same route and body, plus the offer's link token.
    func testOfferPurchaseSendsTheLinkTokenToTheBookingPagesRoute() async throws {
        var body: [String: Any]?
        var path: String?
        GiftStubURLProtocol.requestHandler = { request in
            path = request.url?.path
            body = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as? [String: Any]
            return Self.response(for: request, json: #"{ "checkout": \#(Self.checkoutJSON(purpose: "CREDIT_PURCHASE")), "paymentId": "p" }"#)
        }
        let pack = offer("special-offer:offer_1", "pack", credits: 3, price: 5)
        _ = try await makeClient().purchaseCredits(
            baseURL: URL(string: "https://api.example.test")!, bearerToken: "t", studioSubdomain: "reformed",
            locationId: pack.locationId, classTypeId: pack.classTypeId, option: pack.option,
            purchaseAttemptId: "mobile_attempt_1234567890", autoRenew: false, savePaymentMethod: false,
            recurringConsentAccepted: false, nativeReturnUrl: nil,
            extras: MobileCreditPurchaseExtras(specialOfferToken: "SP7hjIUKy8uEAq4U3UaqG54o")
        )
        XCTAssertEqual(path, "/api/booking/reformed/create-credit-purchase-intent")
        XCTAssertEqual(body?["specialOfferToken"] as? String, "SP7hjIUKy8uEAq4U3UaqG54o")
        XCTAssertEqual(body?["purchaseFor"] as? String, "self")
        XCTAssertEqual(body?["autoRenew"] as? Bool, false)
        XCTAssertNil(body?["customerSavedMethodConsent"])
        XCTAssertNil(body?["promotionCode"])
    }

    // MARK: Helpers

    private func makeClient() -> NativeFeatureClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [GiftStubURLProtocol.self]
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        return NativeFeatureClient(session: URLSession(configuration: configuration, delegate: nil, delegateQueue: queue))
    }

    private static func response(for request: URLRequest, json: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!, Data(json.utf8))
    }

    private static func checkoutJSON(purpose: String) -> String {
        """
        {
          "version": 1,
          "checkoutId": "checkout_gift_123",
          "provider": "STRIPE",
          "purpose": "\(purpose)",
          "status": "REQUIRES_ACTION",
          "amount": { "minor": 15000, "currency": "EUR" },
          "presentation": { "kind": "HOSTED_REDIRECT", "url": "https://pay.example.test/gift", "expiresAt": null },
          "statusUrl": "/api/payments/provider-checkouts/checkout_gift_123",
          "completeUrl": "/api/payments/provider-checkouts/checkout_gift_123/complete",
          "cancelUrl": null
        }
        """
    }

    private static let emptyScheduleJSON = """
    {
      "role": "CLIENT",
      "studio": { "id": "studio", "name": "Studio", "subdomain": "reformed", "primaryColor": "#111111", "currency": "EUR" },
      "from": "2026-12-01T00:00:00.000Z",
      "to": "2026-12-02T00:00:00.000Z",
      "mode": "all",
      "items": []
    }
    """

    private static func bodyData(for request: URLRequest) -> Data {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1_024)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}

private final class GiftStubURLProtocol: URLProtocol {
    nonisolated(unsafe) static var requestHandler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let handler = Self.requestHandler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
    override func stopLoading() {}
}

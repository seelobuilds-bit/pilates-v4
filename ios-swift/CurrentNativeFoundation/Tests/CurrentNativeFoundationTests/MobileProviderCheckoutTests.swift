import Foundation
import XCTest
@testable import CurrentNativeFoundation

final class MobileProviderCheckoutTests: XCTestCase {
    override func tearDown() {
        StubURLProtocol.requestHandler = nil
        super.tearDown()
    }

    func testProviderEnvelopeDecodesWithoutAProviderSpecificClientRelease() throws {
        let checkout = try JSONDecoder().decode(
            MobileProviderCheckoutEnvelope.self,
            from: Data(
                Self.checkoutJSON(
                    provider: "A_FUTURE_HOSTED_PROVIDER",
                    status: "REQUIRES_ACTION",
                    url: "https://pay.example.test/session/checkout_123"
                ).utf8
            )
        )

        XCTAssertEqual(checkout.provider, "A_FUTURE_HOSTED_PROVIDER")
        XCTAssertEqual(
            try checkout.validatedHostedURLForBooking()?.absoluteString,
            "https://pay.example.test/session/checkout_123"
        )

        let insecure = try JSONDecoder().decode(
            MobileProviderCheckoutEnvelope.self,
            from: Data(
                Self.checkoutJSON(
                    provider: "STRIPE",
                    status: "REQUIRES_ACTION",
                    url: "http://pay.example.test/session/checkout_123"
                ).utf8
            )
        )
        XCTAssertThrowsError(try insecure.validatedHostedURLForBooking()) { error in
            XCTAssertEqual(error as? MobileCheckoutValidationError, .insecureURL)
        }
    }

    func testNativeStripeEnvelopeBuildsAnInAppPaymentSheet() throws {
        let checkout = try JSONDecoder().decode(
            MobileProviderCheckoutEnvelope.self,
            from: Data(
                """
                {
                  "version": 1,
                  "checkoutId": "checkout_native_123",
                  "provider": "STRIPE",
                  "purpose": "BOOKING",
                  "status": "REQUIRES_ACTION",
                  "amount": { "minor": 6000, "currency": "GBP" },
                  "presentation": {
                    "kind": "NATIVE_STRIPE",
                    "clientSecret": "pi_native_secret_123",
                    "customerId": "cus_123",
                    "ephemeralKeySecret": null,
                    "customerSessionClientSecret": "cuss_123_secret_456",
                    "publishableKey": "pk_test_123",
                    "stripeAccountId": null,
                    "merchantDisplayName": "Reformed Pilates",
                    "returnUrl": "reformedpilates://stripe-redirect",
                    "fallback": null
                  },
                  "statusUrl": "https://api.example.test/status",
                  "completeUrl": "https://api.example.test/complete",
                  "cancelUrl": null
                }
                """.utf8
            )
        )

        let sheet = try checkout.nativeStripePaymentSheetForBooking(paymentId: "payment_123")
        XCTAssertEqual(sheet.checkoutId, "checkout_native_123")
        XCTAssertEqual(sheet.customerId, "cus_123")
        XCTAssertEqual(sheet.customerSessionClientSecret, "cuss_123_secret_456")
        XCTAssertEqual(sheet.returnUrl, "reformedpilates://stripe-redirect")
        XCTAssertEqual(sheet.amount, 6000)
        XCTAssertEqual(sheet.currency, "GBP")
    }

    func testNativeStripeCreditPurchaseEnvelopeBuildsAnInAppPaymentSheet() throws {
        let checkout = try JSONDecoder().decode(
            MobileProviderCheckoutEnvelope.self,
            from: Data(
                """
                {
                  "version": 1,
                  "checkoutId": "checkout_credit_native_123",
                  "provider": "STRIPE",
                  "purpose": "CREDIT_PURCHASE",
                  "status": "REQUIRES_ACTION",
                  "amount": { "minor": 7200, "currency": "EUR" },
                  "presentation": {
                    "kind": "NATIVE_STRIPE",
                    "clientSecret": "pi_credit_secret_123",
                    "customerId": "cus_123",
                    "ephemeralKeySecret": null,
                    "customerSessionClientSecret": "cuss_123_secret_456",
                    "publishableKey": "pk_test_123",
                    "stripeAccountId": null,
                    "merchantDisplayName": "Reformed Pilates",
                    "returnUrl": "reformedpilates://stripe-redirect"
                  },
                  "statusUrl": "https://api.example.test/status",
                  "completeUrl": "https://api.example.test/complete",
                  "cancelUrl": null
                }
                """.utf8
            )
        )

        let sheet = try checkout.nativeStripePaymentSheetForCreditPurchase(
            paymentId: "payment_credit_123"
        )
        XCTAssertEqual(sheet.checkoutId, "checkout_credit_native_123")
        XCTAssertEqual(sheet.paymentId, "payment_credit_123")
        XCTAssertEqual(sheet.amount, 7200)
        XCTAssertEqual(sheet.currency, "EUR")
    }

    func testEmbeddedProviderUsesCurrentOwnedInAppCheckoutPage() throws {
        let checkout = try JSONDecoder().decode(
            MobileProviderCheckoutEnvelope.self,
            from: Data(
                """
                {
                  "version": 1,
                  "checkoutId": "checkout_embedded_123",
                  "provider": "MOLLIE",
                  "purpose": "BOOKING",
                  "status": "REQUIRES_ACTION",
                  "amount": { "minor": 2400, "currency": "EUR" },
                  "presentation": {
                    "kind": "EMBEDDED_WEB",
                    "sdk": "MOLLIE",
                    "clientSecret": "pending_123",
                    "publicKey": "test_123",
                    "sessionId": "session_123",
                    "fallback": null
                  },
                  "presentUrl": "https://api.example.test/payments/checkouts/checkout_embedded_123?token=present",
                  "statusUrl": "https://api.example.test/api/payments/checkouts/checkout_embedded_123/status?token=status",
                  "completeUrl": "https://api.example.test/api/payments/checkouts/checkout_embedded_123/complete?token=complete",
                  "cancelUrl": null
                }
                """.utf8
            )
        )

        XCTAssertEqual(
            try checkout.validatedInAppURLForBooking()?.host,
            "api.example.test"
        )
    }

    func testEmbeddedProviderRejectsPresentationFromAnotherOrigin() throws {
        let checkout = try JSONDecoder().decode(
            MobileProviderCheckoutEnvelope.self,
            from: Data(
                """
                {
                  "version": 1,
                  "checkoutId": "checkout_embedded_123",
                  "provider": "SQUARE",
                  "purpose": "BOOKING",
                  "status": "REQUIRES_ACTION",
                  "amount": { "minor": 2400, "currency": "EUR" },
                  "presentation": {
                    "kind": "EMBEDDED_WEB",
                    "sdk": "SQUARE",
                    "clientSecret": "order_123",
                    "publicKey": "test_123",
                    "sessionId": "session_123",
                    "fallback": null
                  },
                  "presentUrl": "https://evil.example.test/payments/checkouts/checkout_embedded_123?token=present",
                  "statusUrl": "https://api.example.test/api/payments/checkouts/checkout_embedded_123/status?token=status",
                  "completeUrl": "https://api.example.test/api/payments/checkouts/checkout_embedded_123/complete?token=complete",
                  "cancelUrl": null
                }
                """.utf8
            )
        )

        XCTAssertThrowsError(try checkout.validatedInAppURLForBooking()) { error in
            XCTAssertEqual(error as? MobileCheckoutValidationError, .insecureURL)
        }
    }

    @MainActor
    func testAttemptStoreKeepsOneAttemptUntilExplicitlyCleared() {
        let (defaults, suiteName) = isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let store = MobileBookingAttemptStore(defaults: defaults)

        let first = store.attemptID(for: "class_123")
        XCTAssertEqual(store.attemptID(for: "class_123"), first)
        XCTAssertTrue(first.hasPrefix("mobile_"))

        store.clearAttemptID(for: "class_123")
        XCTAssertNotEqual(store.attemptID(for: "class_123"), first)
    }

    func testFeatureClientSendsStableAttemptAndProviderRequirement() async throws {
        var capturedBookingBody: [String: Any]?
        var capturedConfirmationBody: [String: Any]?
        StubURLProtocol.requestHandler = { request in
            let path = request.url?.path
            if path == "/api/mobile/schedule/book" {
                capturedBookingBody = try JSONSerialization.jsonObject(
                    with: Self.bodyData(for: request)
                ) as? [String: Any]
                return Self.response(
                    for: request,
                    json: """
                    {
                      "success": false,
                      "requiresProviderCheckout": true,
                      "checkout": \(Self.checkoutJSON(provider: "MOLLIE", status: "REQUIRES_ACTION", url: "https://pay.example.test/checkout"))
                    }
                    """
                )
            }
            capturedConfirmationBody = try JSONSerialization.jsonObject(
                with: Self.bodyData(for: request)
            ) as? [String: Any]
            return Self.response(
                for: request,
                json: """
                {
                  "success": false,
                  "status": "PROCESSING",
                  "paymentId": "payment_123"
                }
                """
            )
        }

        let client = makeClient()
        let result = try await client.bookClass(
            baseURL: URL(string: "https://api.example.test")!,
            bearerToken: "token",
            classSessionId: "class_123",
            useCredit: false,
            futureMembershipPlanId: nil,
            paymentAttemptId: "mobile_stable_attempt_123",
            requireProviderCheckout: true,
            bookingType: "pack",
            offerId: "pack-four",
            packSize: 4,
            autoRenew: true,
            recurringConsentAccepted: true,
            nativeReturnUrl: "riverflowpilates://stripe-redirect"
        )
        XCTAssertEqual(result.checkout?.provider, "MOLLIE")
        XCTAssertEqual(capturedBookingBody?["paymentAttemptId"] as? String, "mobile_stable_attempt_123")
        XCTAssertEqual(capturedBookingBody?["requireProviderCheckout"] as? Bool, true)
        XCTAssertEqual(capturedBookingBody?["bookingType"] as? String, "pack")
        XCTAssertEqual(capturedBookingBody?["offerId"] as? String, "pack-four")
        XCTAssertEqual(capturedBookingBody?["packSize"] as? Int, 4)
        XCTAssertEqual(capturedBookingBody?["autoRenew"] as? Bool, true)
        XCTAssertEqual(
            capturedBookingBody?["checkoutPresentation"] as? String,
            "EMBEDDED_WEB"
        )
        XCTAssertEqual(
            capturedBookingBody?["nativeReturnUrl"] as? String,
            "riverflowpilates://stripe-redirect"
        )
        let recurringConsent = capturedBookingBody?["recurringConsent"] as? [String: Any]
        XCTAssertEqual(recurringConsent?["accepted"] as? Bool, true)
        XCTAssertEqual(recurringConsent?["version"] as? Int, 1)
        XCTAssertNil(capturedBookingBody?["customerSavedMethodConsent"])

        let completion = try await client.confirmProviderCheckout(
            baseURL: URL(string: "https://api.example.test")!,
            bearerToken: "token",
            checkoutId: "checkout_123"
        )
        XCTAssertEqual(completion.status, "PROCESSING")
        XCTAssertEqual(capturedConfirmationBody?["checkoutId"] as? String, "checkout_123")
    }

    func testFeatureClientPurchasesCreditsWithoutSelectingOrBookingAClass() async throws {
        var capturedBody: [String: Any]?
        StubURLProtocol.requestHandler = { request in
            XCTAssertEqual(
                request.url?.path,
                "/api/booking/reformed/create-credit-purchase-intent"
            )
            capturedBody = try JSONSerialization.jsonObject(
                with: Self.bodyData(for: request)
            ) as? [String: Any]
            return Self.response(
                for: request,
                json: """
                {
                  "checkout": \(Self.checkoutJSON(
                    provider: "MOLLIE",
                    status: "REQUIRES_ACTION",
                    url: "https://pay.example.test/credits",
                    purpose: "CREDIT_PURCHASE"
                  )),
                  "paymentId": "payment_credits_123",
                  "amount": 7500,
                  "currency": "GBP",
                  "creditsPurchased": 5
                }
                """
            )
        }

        let response = try await makeClient().purchaseCredits(
            baseURL: URL(string: "https://api.example.test")!,
            bearerToken: "token",
            studioSubdomain: "reformed",
            locationId: "donegal",
            classTypeId: "reformer",
            option: .init(
                id: "pack:five-pack",
                bookingType: "pack",
                offerId: "five-pack",
                label: "Five class pack",
                description: "Five flexible credits",
                price: 75,
                currency: "GBP",
                credits: 5,
                recurring: false,
                autoRenewAvailable: true,
                isDefault: false
            ),
            purchaseAttemptId: "mobile_credit_attempt_123",
            autoRenew: true,
            savePaymentMethod: false,
            recurringConsentAccepted: true,
            nativeReturnUrl: "reformedpilates://stripe-redirect"
        )

        XCTAssertEqual(
            try response.checkout?.validatedHostedURLForCreditPurchase()?.absoluteString,
            "https://pay.example.test/credits"
        )
        XCTAssertEqual(capturedBody?["locationId"] as? String, "donegal")
        XCTAssertEqual(capturedBody?["classTypeId"] as? String, "reformer")
        XCTAssertEqual(capturedBody?["bookingType"] as? String, "pack")
        XCTAssertEqual(capturedBody?["offerId"] as? String, "five-pack")
        XCTAssertEqual(capturedBody?["purchaseAttemptId"] as? String, "mobile_credit_attempt_123")
        XCTAssertNil(capturedBody?["classSessionId"])
        XCTAssertEqual(capturedBody?["autoRenew"] as? Bool, true)
        XCTAssertEqual(capturedBody?["checkoutPresentation"] as? String, "EMBEDDED_WEB")
        XCTAssertEqual(
            capturedBody?["nativeReturnUrl"] as? String,
            "reformedpilates://stripe-redirect"
        )
        let consent = capturedBody?["recurringConsent"] as? [String: Any]
        XCTAssertEqual(consent?["accepted"] as? Bool, true)
    }

    @MainActor
    func testManualReviewRetainsAttemptAndDoesNotReportBookingSuccess() async {
        let (defaults, suiteName) = isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let attemptStore = MobileBookingAttemptStore(defaults: defaults)
        let stableAttempt = attemptStore.attemptID(for: "class_123")

        StubURLProtocol.requestHandler = { request in
            if request.url?.path == "/api/mobile/schedule/book" {
                return Self.response(
                    for: request,
                    json: """
                    {
                      "success": false,
                      "requiresProviderCheckout": true,
                      "checkout": \(Self.checkoutJSON(provider: "ADYEN", status: "REQUIRES_ACTION", url: "https://pay.example.test/checkout"))
                    }
                    """
                )
            }
            return Self.response(
                for: request,
                json: """
                {
                  "success": false,
                  "status": "MANUAL_REVIEW",
                  "paymentId": "payment_123",
                  "message": "Payment needs review. Do not try to pay again."
                }
                """
            )
        }

        let store = ClientBookingsStore(
            baseURL: URL(string: "https://api.example.test")!,
            token: "token",
            client: makeClient(),
            attemptStore: attemptStore,
            providerPollAttempts: 1,
            providerPollDelay: {}
        )

        let booked = await store.book(
            classSessionId: "class_123",
            useCredit: false,
            futureMembershipPlanId: nil,
            requireProviderCheckout: true
        )
        XCTAssertFalse(booked)
        XCTAssertNotNil(store.pendingProviderCheckout)

        let confirmed = await store.confirmProviderCheckout(classSessionId: "class_123")
        XCTAssertFalse(confirmed)
        XCTAssertNil(store.pendingProviderCheckout)
        XCTAssertTrue(store.errorMessage?.contains("Do not try to pay again") == true)
        XCTAssertEqual(attemptStore.attemptID(for: "class_123"), stableAttempt)
    }

    @MainActor
    func testTerminalFailureClearsAttemptBeforeAnyStalePresentationIsUsed() async {
        let (defaults, suiteName) = isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let attemptStore = MobileBookingAttemptStore(defaults: defaults)
        let failedAttempt = attemptStore.attemptID(for: "class_failed")
        StubURLProtocol.requestHandler = { request in
            Self.response(
                for: request,
                json: """
                {
                  "success": false,
                  "requiresProviderCheckout": true,
                  "message": "Payment was not completed.",
                  "checkout": \(Self.checkoutJSON(provider: "MOLLIE", status: "FAILED", url: "http://stale.example.test/checkout"))
                }
                """
            )
        }
        let store = ClientBookingsStore(
            baseURL: URL(string: "https://api.example.test")!,
            token: "token",
            client: makeClient(),
            attemptStore: attemptStore,
            providerPollAttempts: 1,
            providerPollDelay: {}
        )

        let booked = await store.book(
            classSessionId: "class_failed",
            useCredit: false,
            futureMembershipPlanId: nil,
            requireProviderCheckout: true
        )

        XCTAssertFalse(booked)
        XCTAssertEqual(store.errorMessage, "Payment was not completed.")
        XCTAssertNotEqual(attemptStore.attemptID(for: "class_failed"), failedAttempt)
    }

    @MainActor
    func testRecurringWebHandoffIsSecureAndNeverReportsACompletedBooking() async {
        let (defaults, suiteName) = isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let attemptStore = MobileBookingAttemptStore(defaults: defaults)
        let originalAttempt = attemptStore.attemptID(for: "class_recurring")
        StubURLProtocol.requestHandler = { request in
            Self.response(
                for: request,
                json: """
                {
                  "success": false,
                  "requiresWebCheckout": true,
                  "checkoutUrl": "https://current.example.test/studio/book?source=mobile&recurringConsent=required",
                  "message": "Review recurring terms."
                }
                """
            )
        }
        let store = ClientBookingsStore(
            baseURL: URL(string: "https://api.example.test")!,
            token: "token",
            client: makeClient(),
            attemptStore: attemptStore,
            providerPollAttempts: 1,
            providerPollDelay: {}
        )

        let booked = await store.book(
            classSessionId: "class_recurring",
            useCredit: false,
            futureMembershipPlanId: nil,
            requireProviderCheckout: true
        )

        XCTAssertFalse(booked)
        XCTAssertEqual(store.pendingWebCheckoutURL?.scheme, "https")
        XCTAssertNil(store.pendingProviderCheckout)
        XCTAssertNil(store.pendingPaymentSheet)
        XCTAssertNotEqual(attemptStore.attemptID(for: "class_recurring"), originalAttempt)
    }

    @MainActor
    func testProcessingCheckoutPollsToSuccessBeforeClearingAttempt() async {
        let (defaults, suiteName) = isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let attemptStore = MobileBookingAttemptStore(defaults: defaults)
        let originalAttempt = attemptStore.attemptID(for: "class_processing")
        var confirmationCount = 0
        StubURLProtocol.requestHandler = { request in
            switch request.url?.path {
            case "/api/mobile/schedule/book":
                return Self.response(
                    for: request,
                    json: """
                    {
                      "success": false,
                      "requiresProviderCheckout": true,
                      "checkout": \(Self.checkoutJSON(provider: "SQUARE", status: "PROCESSING", url: "https://pay.example.test/checkout"))
                    }
                    """
                )
            case "/api/mobile/schedule/confirm-provider-checkout":
                confirmationCount += 1
                return Self.response(
                    for: request,
                    json: confirmationCount == 1
                        ? """
                          { "success": false, "status": "PROCESSING", "paymentId": "payment_123" }
                          """
                        : """
                          { "success": true, "status": "SUCCEEDED", "paymentId": "payment_123", "bookingId": "booking_123" }
                          """
                )
            default:
                return Self.response(for: request, json: Self.emptyScheduleJSON)
            }
        }
        let store = ClientBookingsStore(
            baseURL: URL(string: "https://api.example.test")!,
            token: "token",
            client: makeClient(),
            attemptStore: attemptStore,
            providerPollAttempts: 2,
            providerPollDelay: {}
        )

        let booked = await store.book(
            classSessionId: "class_processing",
            useCredit: false,
            futureMembershipPlanId: nil,
            requireProviderCheckout: true
        )

        XCTAssertTrue(booked)
        XCTAssertEqual(confirmationCount, 2)
        XCTAssertNil(store.pendingProviderCheckout)
        XCTAssertNil(store.errorMessage)
        XCTAssertNotEqual(attemptStore.attemptID(for: "class_processing"), originalAttempt)
    }

    @MainActor
    func testScheduleReusesCatalogAndUpcomingDataWhenChangingDays() async {
        let requestCountByMode = LockedModeCounter()
        let requestHandler: @Sendable (URLRequest) throws -> (HTTPURLResponse, Data) = { request in
            let components = URLComponents(
                url: request.url!,
                resolvingAgainstBaseURL: false
            )
            let mode = components?.queryItems?
                .first(where: { $0.name == "mode" })?.value ?? "missing"
            requestCountByMode.increment(mode)
            return Self.response(for: request, json: Self.emptyScheduleJSON)
        }
        StubURLProtocol.requestHandler = requestHandler
        let store = ClientBookingsStore(
            baseURL: URL(string: "https://api.example.test")!,
            token: "token",
            client: makeClient()
        )
        let firstDay = Date(timeIntervalSince1970: 1_786_118_400)
        let secondDay = firstDay.addingTimeInterval(24 * 60 * 60)

        await store.load(availableDate: firstDay)
        await store.load(availableDate: secondDay)

        XCTAssertEqual(requestCountByMode.value(for: "all"), 2)
        XCTAssertEqual(requestCountByMode.value(for: "booked"), 1)
        XCTAssertEqual(requestCountByMode.value(for: "catalog"), 1)
        await store.load(availableDate: secondDay, forceRefresh: true)
        XCTAssertEqual(requestCountByMode.value(for: "all"), 3)
        XCTAssertEqual(requestCountByMode.value(for: "booked"), 2)
        XCTAssertEqual(requestCountByMode.value(for: "catalog"), 2)
        XCTAssertNil(store.errorMessage)
    }

    func testMultiSeatRequestPreservesQuantityAndCreditSelection() async throws {
        StubURLProtocol.requestHandler = { request in
            XCTAssertEqual(request.url?.path, "/api/mobile/schedule/book-seats")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer client-token")
            let body = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as! [String: Any]
            XCTAssertEqual(body["quantity"] as? Int, 3)
            XCTAssertEqual(body["classSessionId"] as? String, "class_group")
            XCTAssertEqual(body["useCredit"] as? Bool, true)
            XCTAssertEqual(body["paymentAttemptId"] as? String, "group-attempt")
            return Self.response(for: request, json: #"{"success":true,"bookingId":"booking_group"}"#)
        }
        let response = try await makeClient().bookSeats(baseURL: URL(string: "https://api.example.test")!, bearerToken: "client-token", classSessionId: "class_group", quantity: 3, useCredit: true, futureMembershipPlanId: nil, paymentAttemptId: "group-attempt", option: nil, autoRenew: false, savePaymentMethod: false, recurringConsentAccepted: false)
        XCTAssertTrue(response.success)
    }

    func testWaitlistRequestUsesAuthenticatedSession() async throws {
        StubURLProtocol.requestHandler = { request in
            XCTAssertEqual(request.url?.path, "/api/mobile/schedule/waitlist")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer client-token")
            let body = try JSONSerialization.jsonObject(with: Self.bodyData(for: request)) as! [String: Any]
            XCTAssertEqual(body["classSessionId"] as? String, "full_class")
            XCTAssertNil(body["clientId"])
            return Self.response(for: request, json: #"{"success":true}"#)
        }
        let response = try await makeClient().joinWaitlist(baseURL: URL(string: "https://api.example.test")!, bearerToken: "client-token", classSessionId: "full_class")
        XCTAssertEqual(response.success, true)
    }

    @MainActor
    func testCancelledScheduleLoadDoesNotSurfaceRetryError() async {
        StubURLProtocol.requestHandler = { _ in
            throw URLError(.cancelled)
        }
        let store = ClientBookingsStore(
            baseURL: URL(string: "https://api.example.test")!,
            token: "token",
            client: makeClient()
        )

        await store.load()

        XCTAssertNil(store.snapshot)
        XCTAssertNil(store.errorMessage)
        XCTAssertFalse(store.isLoading)
    }

    private func makeClient() -> NativeFeatureClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubURLProtocol.self]
        let delegateQueue = OperationQueue()
        delegateQueue.maxConcurrentOperationCount = 1
        return NativeFeatureClient(
            session: URLSession(
                configuration: configuration,
                delegate: nil,
                delegateQueue: delegateQueue
            )
        )
    }

    @MainActor
    private func isolatedDefaults() -> (UserDefaults, String) {
        let suiteName = "MobileProviderCheckoutTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defaults.removePersistentDomain(forName: suiteName)
        return (defaults, suiteName)
    }

    private static func response(for request: URLRequest, json: String) -> (HTTPURLResponse, Data) {
        (
            HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!,
            Data(json.utf8)
        )
    }

    private static let emptyScheduleJSON = """
    {
      "role": "CLIENT",
      "studio": {
        "id": "studio",
        "name": "Studio",
        "subdomain": "studio",
        "primaryColor": "#111111",
        "currency": "EUR"
      },
      "from": "2026-08-04T00:00:00.000Z",
      "to": "2026-08-05T00:00:00.000Z",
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

    private static func checkoutJSON(
        provider: String,
        status: String,
        url: String,
        purpose: String = "BOOKING"
    ) -> String {
        """
        {
          "version": 1,
          "checkoutId": "checkout_123",
          "provider": "\(provider)",
          "purpose": "\(purpose)",
          "status": "\(status)",
          "amount": { "minor": 1800, "currency": "EUR" },
          "presentation": {
            "kind": "HOSTED_REDIRECT",
            "url": "\(url)",
            "expiresAt": null
          },
          "statusUrl": "/api/payments/provider-checkouts/checkout_123",
          "completeUrl": "/api/payments/provider-checkouts/checkout_123/complete",
          "cancelUrl": null
        }
        """
    }
}

private final class LockedModeCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: Int] = [:]

    func increment(_ mode: String) {
        lock.lock()
        values[mode, default: 0] += 1
        lock.unlock()
    }

    func value(for mode: String) -> Int? {
        lock.lock()
        defer { lock.unlock() }
        return values[mode]
    }
}

private final class StubURLProtocol: URLProtocol {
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

#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(StripePaymentSheet)
import StripePaymentSheet
#endif

/// Runs one booking or purchase for the new member look.
///
/// This is NOT a new way to pay. It drives the same `ClientBookingsStore` calls, in the same order
/// and with the same arguments, as `ClientBookingsLiveScreen` (the look members have today), and it
/// shows the same Stripe sheet and the same secure payment page. Only the screen around it is new.
@MainActor
final class MemberCheckoutFlow: ObservableObject {
    enum Outcome: Equatable {
        case booked
        case purchased
        case waitlisted
    }

    @Published var outcome: Outcome?
    @Published var isWorking = false
    @Published var paymentSheetPayload: MobileBookingPaymentSheet?
#if os(iOS)
    @Published var secureCheckoutSheet: NativeSecureCheckoutSheet?
#endif

    let store: ClientBookingsStore
    let context: NativeAuthenticatedContext
    var availableDate: Date

    private var providerCheckoutClassSessionID: String?
    private var providerCheckoutCreditOfferID: String?
    private var pendingBookingCard: NativeBookingCard?

    init(store: ClientBookingsStore, context: NativeAuthenticatedContext, availableDate: Date) {
        self.store = store
        self.context = context
        self.availableDate = availableDate
    }

    /// Same rule as `ClientBookingsLiveScreen.canUseCredits`.
    static func canUseCredits(_ card: NativeBookingCard, quantity: Int) -> Bool {
        card.useCredit && ((card.availableCredits ?? 0) >= quantity || (quantity == 1 && card.futureMembershipPlanId != nil))
    }

    // MARK: Booking a class (mirrors ClientBookingsLiveScreen.startBooking)

    func startBooking(
        card: NativeBookingCard,
        quantity: Int,
        option: MobileBookingOption? = nil,
        autoRenew: Bool = false,
        savePaymentMethod: Bool = false,
        recurringConsentAccepted: Bool = false
    ) async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        pendingBookingCard = card
        let succeeded = await store.book(
            classSessionId: card.id,
            useCredit: Self.canUseCredits(card, quantity: quantity),
            futureMembershipPlanId: card.futureMembershipPlanId,
            requireProviderCheckout: card.requireProviderCheckout,
            bookingOption: option,
            autoRenew: autoRenew,
            savePaymentMethod: savePaymentMethod,
            recurringConsentAccepted: recurringConsentAccepted,
            quantity: quantity,
            availableDate: availableDate
        )
        if succeeded {
            finishBooking()
        }
        if let pendingPaymentSheet = store.pendingPaymentSheet {
            paymentSheetPayload = pendingPaymentSheet
        }
#if os(iOS)
        if
            let providerCheckout = store.pendingProviderCheckout,
            let hostedURL = try? providerCheckout.validatedInAppURLForBooking()
        {
            providerCheckoutCreditOfferID = nil
            providerCheckoutClassSessionID = card.id
            secureCheckoutSheet = NativeSecureCheckoutSheet(
                id: "provider-\(providerCheckout.checkoutId)",
                url: hostedURL
            )
        } else if let webCheckoutURL = store.pendingWebCheckoutURL {
            providerCheckoutClassSessionID = nil
            secureCheckoutSheet = NativeSecureCheckoutSheet(
                id: "web-\(card.id)",
                url: webCheckoutURL
            )
        }
#endif
        if
            !succeeded,
            store.pendingPaymentSheet == nil,
            store.pendingProviderCheckout == nil,
            store.pendingWebCheckoutURL == nil
        {
            pendingBookingCard = nil
        }
    }

    func joinWaitlist(card: NativeBookingCard) async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        await store.joinWaitlist(classSessionId: card.id, availableDate: availableDate)
        if store.errorMessage == nil {
            outcome = .waitlisted
            MemberHaptics.success()
        }
    }

    // MARK: Buying a pack or membership (mirrors ClientBookingsLiveScreen.startCreditPurchase)

    /// With `gift`, the same purchase bought as a gift voucher (the booking page's "As a gift").
    func startCreditPurchase(
        offer: NativeBookingOffer,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool,
        gift: MobileGiftRecipient? = nil,
        extras: MobileCreditPurchaseExtras = MobileCreditPurchaseExtras()
    ) async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        guard !context.studioSubdomain.isEmpty else {
            store.setPaymentError("The studio could not be identified safely. Please sign in again before purchasing credits.")
            return
        }
        let completed = await store.purchaseCredits(
            offer: offer,
            studioSubdomain: context.studioSubdomain,
            autoRenew: autoRenew,
            savePaymentMethod: savePaymentMethod,
            recurringConsentAccepted: recurringConsentAccepted,
            availableDate: availableDate,
            gift: gift,
            extras: extras
        )
        if let pendingPaymentSheet = store.pendingPaymentSheet {
            paymentSheetPayload = pendingPaymentSheet
        }
#if os(iOS)
        if
            let providerCheckout = store.pendingProviderCheckout,
            let hostedURL = try? (gift == nil
                ? providerCheckout.validatedInAppURLForCreditPurchase()
                : providerCheckout.validatedInAppURLForGiftPurchase())
        {
            providerCheckoutClassSessionID = nil
            providerCheckoutCreditOfferID = offer.id
            secureCheckoutSheet = NativeSecureCheckoutSheet(
                id: "credit-provider-\(providerCheckout.checkoutId)",
                url: hostedURL
            )
        }
#endif
        if
            completed,
            store.pendingPaymentSheet == nil,
            store.pendingProviderCheckout == nil,
            store.errorMessage == nil
        {
            finishPurchase()
        }
    }

    // MARK: The secure payment page closed (mirrors the old screen's fullScreenCover onDismiss)

    func secureCheckoutDismissed() {
        if let offerID = providerCheckoutCreditOfferID {
            providerCheckoutCreditOfferID = nil
            pendingBookingCard = nil
            Task {
                let succeeded = await store.confirmCreditProviderCheckout(
                    offerID: offerID,
                    studioSubdomain: context.studioSubdomain,
                    availableDate: availableDate
                )
                if succeeded { finishPurchase() }
            }
        } else if let classSessionID = providerCheckoutClassSessionID {
            providerCheckoutClassSessionID = nil
            Task {
                let succeeded = await store.confirmProviderCheckout(
                    classSessionId: classSessionID,
                    availableDate: availableDate
                )
                if succeeded, pendingBookingCard != nil {
                    finishBooking()
                } else {
                    pendingBookingCard = nil
                }
            }
        } else {
            store.clearPendingWebCheckout()
            Task {
                let card = pendingBookingCard
                await store.load(availableDate: availableDate)
                if
                    let card,
                    store.snapshot?.upcoming.contains(where: { $0.sessionId == card.id }) == true
                {
                    finishBooking()
                } else {
                    pendingBookingCard = nil
                }
            }
        }
    }

    // MARK: The Stripe sheet finished (mirrors the old screen's NativeStripePaymentSheetView handler)

#if os(iOS) && canImport(StripePaymentSheet)
    func paymentSheetFinished(_ result: PaymentSheetResult, payload: MobileBookingPaymentSheet) async {
        switch result {
        case .completed:
            var bookingSucceeded = false
            if store.pendingCreditPurchaseOfferID != nil {
                let purchased = await store.confirmCreditPaymentSheet(
                    studioSubdomain: context.studioSubdomain,
                    paymentIntentId: payload.paymentIntentId,
                    paymentId: payload.paymentId,
                    availableDate: availableDate
                )
                if purchased { finishPurchase() }
            } else if payload.checkoutId != nil {
                if let classSessionID = store.pendingPaymentSheetClassSessionID {
                    bookingSucceeded = await store.confirmProviderCheckout(
                        classSessionId: classSessionID,
                        availableDate: availableDate
                    )
                } else {
                    store.setPaymentError(
                        "Payment completed, but the class could not be identified safely. Please reopen the schedule before trying again."
                    )
                }
            } else {
                bookingSucceeded = await store.confirmPaymentSheet(
                    paymentIntentId: payload.paymentIntentId,
                    paymentId: payload.paymentId,
                    availableDate: availableDate
                )
            }
            if bookingSucceeded, pendingBookingCard != nil {
                finishBooking()
            } else if store.pendingCreditPurchaseOfferID == nil {
                pendingBookingCard = nil
            }
        case .canceled:
            store.clearPendingPaymentSheet()
            pendingBookingCard = nil
        case .failed(let error):
            store.clearPendingPaymentSheet()
            pendingBookingCard = nil
            store.setPaymentError(error.localizedDescription)
        }
        paymentSheetPayload = nil
    }
#endif

    func paymentSheetDismissed() {
        store.clearPendingPaymentSheet()
        Task { await store.load(availableDate: availableDate) }
    }

    private func finishBooking() {
        pendingBookingCard = nil
        outcome = .booked
        MemberHaptics.success()
    }

    private func finishPurchase() {
        outcome = .purchased
        MemberHaptics.success()
    }
}

/// The two payment screens the flow can open: Stripe's sheet and the secure payment page.
/// They are the same views the current member screens use.
struct MemberCheckoutCovers: ViewModifier {
    @ObservedObject var flow: MemberCheckoutFlow
    let theme: StudioTheme

    func body(content: Content) -> some View {
        content
#if os(iOS)
            .fullScreenCover(item: $flow.secureCheckoutSheet, onDismiss: {
                flow.secureCheckoutDismissed()
            }) { presentation in
                NativeSecureCheckoutContainer(
                    presentation: presentation,
                    theme: theme,
                    onClose: { flow.secureCheckoutSheet = nil },
                    onFinished: { flow.secureCheckoutSheet = nil }
                )
            }
#endif
#if os(iOS) && canImport(StripePaymentSheet)
            .fullScreenCover(item: $flow.paymentSheetPayload, onDismiss: {
                flow.paymentSheetDismissed()
            }) { payload in
                NativeStripePaymentSheetView(
                    payload: payload,
                    applePayConfiguration: flow.context.applePayConfiguration
                ) { result in
                    Task { @MainActor in
                        await flow.paymentSheetFinished(result, payload: payload)
                    }
                }
                .ignoresSafeArea()
            }
#endif
    }
}
#endif

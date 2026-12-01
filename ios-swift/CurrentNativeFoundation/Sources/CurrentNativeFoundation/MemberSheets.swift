#if canImport(SwiftUI)
import Foundation
import SwiftUI

// The two bottom sheets of the new member look: one class (book, wait, or manage a booking)
// and one thing to buy (a pack, a membership, a single class).

/// Sizes a bottom sheet to what is inside it, up to nearly full height.
struct MemberSheetChrome: ViewModifier {
    let palette: MemberPalette
    @State private var contentHeight: CGFloat = 420

    func body(content: Content) -> some View {
        ScrollView {
            content
                .padding(.horizontal, 20)
                .padding(.top, 26)
                .padding(.bottom, 18)
                .onGeometryChange(for: CGFloat.self) { proxy in
                    proxy.size.height
                } action: { height in
                    contentHeight = height
                }
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(palette.canvas.ignoresSafeArea())
        .presentationDetents([.height(max(280, contentHeight))])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(36)
        .presentationBackground(palette.canvas)
        .animation(.spring(response: 0.42, dampingFraction: 0.86), value: contentHeight)
    }
}

/// The tick, the headline and the "Done" button after a booking or purchase.
struct MemberDoneView: View {
    let title: String
    let line1: String
    let line2: String
    let pill: String?
    let palette: MemberPalette
    let onDone: () -> Void
    @State private var popped = false

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                Circle().fill(palette.brand)
                Image(systemName: "checkmark")
                    .font(.system(size: 40, weight: .heavy))
                    .foregroundStyle(palette.onBrand)
            }
            .frame(width: 96, height: 96)
            .shadow(color: .black.opacity(0.16), radius: 15, y: 12)
            .scaleEffect(popped ? 1 : 0.4)
            .opacity(popped ? 1 : 0)
            .padding(.top, 18)
            .accessibilityHidden(true)

            Text(title)
                .font(.system(size: 32, weight: .heavy))
                .tracking(-1)
                .foregroundStyle(palette.ink)
                .padding(.top, 22)
            Text(line1)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(palette.ink)
                .multilineTextAlignment(.center)
                .padding(.top, 8)
            if !line2.isEmpty {
                Text(line2)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .multilineTextAlignment(.center)
                    .padding(.top, 3)
            }
            if let pill, !pill.isEmpty {
                Text(pill)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(palette.deep)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .background(Capsule().fill(palette.soft))
                    .padding(.top, 16)
            }
            MemberPrimaryButton(title: "Done", palette: palette, action: onDone)
                .padding(.top, 24)
        }
        .frame(maxWidth: .infinity)
        .onAppear {
            withAnimation(.spring(response: 0.5, dampingFraction: 0.55).delay(0.05)) {
                popped = true
            }
        }
    }
}

/// The wording members must see before a payment that saves a card or renews. Word for word the
/// same as the current booking and purchase screens.
private struct MemberConsentBlock: View {
    let recurringPaymentRequested: Bool
    let savedMethodAvailable: Bool
    let palette: MemberPalette

    var body: some View {
        if recurringPaymentRequested {
            box(
                title: "Future payments are included",
                text: "By continuing, you confirm: I authorise this studio to save my payment method and charge it automatically for future membership or auto-renewal payments until I cancel. I understand that cancelling stops future charges and does not reverse a completed billing period."
            )
        } else if savedMethodAvailable {
            box(
                title: "Card saved for faster checkout",
                text: "By continuing, you confirm: Save this payment method with this studio for faster future purchases. You will still choose and confirm it at checkout, and this does not authorise automatic membership or other unattended charges."
            )
        } else {
            Text("Pay securely by card without leaving the app. Your card will not be saved for this purchase.")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(palette.muted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 4)
        }
    }

    private func box(title: String, text: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(palette.ink)
            Text(text)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(palette.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.card))
    }
}

/// One way to pay, with a round tick when it is the chosen one.
struct MemberChoiceRow: View {
    let title: String
    let subtitle: String
    let isSelected: Bool
    let palette: MemberPalette
    let action: (() -> Void)?

    var body: some View {
        let row = HStack(spacing: 13) {
            ZStack {
                Circle()
                    .fill(isSelected ? palette.brand : palette.card)
                    .overlay(Circle().strokeBorder(palette.line, lineWidth: isSelected ? 0 : 2))
                if isSelected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .heavy))
                        .foregroundStyle(palette.onBrand)
                }
            }
            .frame(width: 26, height: 26)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(palette.ink)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .background(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(palette.card)
                .overlay(
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .strokeBorder(isSelected ? palette.brand : .clear, lineWidth: 2)
                )
        )
        .contentShape(Rectangle())

        if let action {
            Button(action: action) { row }
                .buttonStyle(MemberPressStyle())
                .accessibilityAddTraits(isSelected ? .isSelected : [])
        } else {
            row
        }
    }
}

struct MemberSheetError: View {
    let message: String?
    let palette: MemberPalette

    var body: some View {
        if let message, !message.isEmpty {
            Text(message)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(palette.danger)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.card))
        }
    }
}

// MARK: - One class

struct MemberClassSheet: View {
    let card: NativeBookingCard
    let photo: URL?
    let palette: MemberPalette
    let theme: StudioTheme
    @ObservedObject var store: ClientBookingsStore
    @StateObject private var flow: MemberCheckoutFlow
    let onClose: () -> Void

    @State private var quantity = 1
    @State private var selectedOptionID: String
    @State private var showAllOptions = false
    @State private var autoRenew = false
    @State private var bookingPendingCancel: NativeBookingCard?
    @State private var planPendingCancel: NativeBookingCard?
    @State private var didAct = false

    init(
        card: NativeBookingCard,
        photo: URL?,
        palette: MemberPalette,
        theme: StudioTheme,
        store: ClientBookingsStore,
        context: NativeAuthenticatedContext,
        availableDate: Date,
        onClose: @escaping () -> Void
    ) {
        self.card = card
        self.photo = photo
        self.palette = palette
        self.theme = theme
        self.store = store
        self.onClose = onClose
        _flow = StateObject(wrappedValue: MemberCheckoutFlow(store: store, context: context, availableDate: availableDate))
        let initial = card.bookingOptions.first(where: \.isDefault) ?? card.bookingOptions.first
        _selectedOptionID = State(initialValue: initial?.id ?? "")
    }

    private var isBooked: Bool { card.actionKind == .cancel }
    private var maxSpaces: Int { max(1, min(10, card.remainingSpots ?? 1)) }
    private var usesCredit: Bool { MemberCheckoutFlow.canUseCredits(card, quantity: quantity) }
    private var selectedOption: MobileBookingOption? {
        card.bookingOptions.first(where: { $0.id == selectedOptionID })
    }
    private var recurringPaymentRequested: Bool {
        selectedOption?.recurring == true || (selectedOption?.autoRenewAvailable == true && autoRenew)
    }
    /// Same rule as the current payment screen: more than one space needs a price for that many.
    private var canConfirmOption: Bool {
        selectedOption != nil && (quantity == 1 || selectedOption?.totalPriceByQuantity?[String(quantity)] != nil)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let outcome = flow.outcome {
                doneView(outcome)
            } else {
                header
                if isBooked {
                    bookedSection
                } else if card.actionKind == .book {
                    bookSection
                } else if card.actionKind == .waitlist {
                    waitlistSection
                } else {
                    closedSection
                }
            }
        }
        .modifier(MemberSheetChrome(palette: palette))
        .modifier(MemberCheckoutCovers(flow: flow, theme: theme))
        .modifier(
            NativeCancelConfirmationModifier(
                booking: $bookingPendingCancel,
                plan: $planPendingCancel,
                onCancelBooking: { booking in
                    Task {
                        didAct = true
                        let cancelled = await store.cancel(bookingId: booking.id, availableDate: flow.availableDate)
                        if cancelled { onClose() }
                    }
                },
                onCancelPlan: { _ in }
            )
        )
        .interactiveDismissDisabled(flow.isWorking)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 0) {
            if photo != nil {
                MemberPhoto(url: photo, palette: palette)
                    .frame(height: 170)
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                    .overlay(alignment: .topLeading) { availabilityChip.padding(12) }
                    .padding(.bottom, 18)
            } else if !isBooked, card.availabilityLabel != nil {
                availabilityChip.padding(.bottom, 12)
            }
            Text(card.title)
                .font(.system(size: 28, weight: .heavy))
                .tracking(-0.9)
                .foregroundStyle(palette.ink)
                .fixedSize(horizontal: false, vertical: true)
            Text(whenLine)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(palette.ink)
                .padding(.top, 6)
            Text("with \(card.teacherName) · \(card.locationName)")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(palette.muted)
                .padding(.top, 3)
        }
        .padding(.horizontal, 4)
    }

    @ViewBuilder
    private var availabilityChip: some View {
        if !isBooked, let label = card.availabilityLabel {
            Text(label)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle((card.remainingSpots ?? 99) <= 3 ? palette.warn : palette.ink)
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(Capsule().fill(photo != nil ? Color.white.opacity(0.94) : palette.card))
        }
    }

    private var whenLine: String {
        guard let start = card.startsAt else { return card.scheduleLabel }
        let day = MemberFormat.day(start)
        if let end = card.endsAt {
            return "\(day) · \(MemberFormat.time(start)) to \(MemberFormat.time(end))"
        }
        return "\(day) · \(MemberFormat.time(start))"
    }

    // MARK: Already booked

    private var bookedSection: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: "checkmark")
                    .font(.system(size: 17, weight: .heavy))
                Text("You're booked")
                    .font(.system(size: 17, weight: .bold))
                Spacer()
            }
            .foregroundStyle(palette.deep)
            .padding(.horizontal, 18)
            .padding(.vertical, 16)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(palette.soft))
            .padding(.top, 20)

            MemberSheetError(message: didAct ? store.errorMessage : nil, palette: palette)
                .padding(.top, 10)

            MemberPrimaryButton(title: "Done", palette: palette, isWorking: store.mutatingCardId == card.id, action: onClose)
                .padding(.top, 14)
            Button {
                MemberHaptics.warning()
                bookingPendingCancel = card
            } label: {
                Text("Cancel this booking")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(palette.danger)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
            }
            .padding(.top, 6)
            .disabled(store.mutatingCardId == card.id)
        }
    }

    // MARK: Book it

    @ViewBuilder
    private var bookSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            if maxSpaces > 1 {
                spacesRow.padding(.top, 18)
            }

            if usesCredit {
                sectionLabel("PAYING WITH", trailing: nil)
                MemberChoiceRow(
                    title: creditTitle,
                    subtitle: creditSubtitle,
                    isSelected: true,
                    palette: palette,
                    action: nil
                )
            } else if !card.bookingOptions.isEmpty {
                sectionLabel(
                    "PAY WITH",
                    trailing: card.bookingOptions.count > 1 ? (showAllOptions ? "Done" : "Change") : nil
                )
                VStack(spacing: 8) {
                    ForEach(showAllOptions ? card.bookingOptions : card.bookingOptions.filter { $0.id == selectedOptionID }) { option in
                        MemberChoiceRow(
                            title: "\(option.label) · \(optionPrice(option))",
                            subtitle: optionSubtitle(option),
                            isSelected: option.id == selectedOptionID,
                            palette: palette,
                            action: card.bookingOptions.count > 1 ? {
                                MemberHaptics.select()
                                withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) {
                                    selectedOptionID = option.id
                                    autoRenew = false
                                    showAllOptions = false
                                }
                            } : nil
                        )
                    }
                }
                if selectedOption?.autoRenewAvailable == true {
                    Toggle("Automatically refill this pack", isOn: $autoRenew)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.ink)
                        .tint(palette.deep)
                        .padding(.horizontal, 4)
                        .padding(.top, 12)
                }
                if recurringPaymentRequested, let selectedOption {
                    Text("Future renewals: \(selectedOption.price.formatted(.currency(code: selectedOption.currency))) per plan period.")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .padding(.horizontal, 4)
                        .padding(.top, 10)
                }
                MemberConsentBlock(
                    recurringPaymentRequested: recurringPaymentRequested,
                    savedMethodAvailable: selectedOption?.customerSavedMethodAvailable == true,
                    palette: palette
                )
                .padding(.top, 10)
            } else if let description = card.bookingActionDescription, !description.isEmpty {
                Text(description)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 4)
                    .padding(.top, 16)
            }

            MemberSheetError(message: didAct ? store.errorMessage : nil, palette: palette)
                .padding(.top, 10)

            MemberPrimaryButton(
                title: confirmTitle,
                palette: palette,
                isWorking: flow.isWorking,
                isDisabled: !usesCredit && !card.bookingOptions.isEmpty && !canConfirmOption
            ) {
                confirm()
            }
            .padding(.top, 14)
        }
    }

    private var spacesRow: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Spaces")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(palette.ink)
                Text("Each space is its own booking on your account.")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(palette.muted)
            }
            Spacer(minLength: 0)
            HStack(spacing: 0) {
                stepButton("minus", enabled: quantity > 1) { quantity -= 1 }
                Text("\(quantity)")
                    .font(.system(size: 18, weight: .heavy))
                    .foregroundStyle(palette.ink)
                    .frame(minWidth: 30)
                    .contentTransition(.numericText())
                stepButton("plus", enabled: quantity < maxSpaces) { quantity += 1 }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(palette.card))
    }

    private func stepButton(_ symbol: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button {
            MemberHaptics.select()
            withAnimation(.snappy) { action() }
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .heavy))
                .foregroundStyle(enabled ? palette.deep : palette.muted.opacity(0.5))
                .frame(width: 44, height: 44)
                .background(Circle().fill(palette.soft))
        }
        .disabled(!enabled)
        .accessibilityLabel(symbol == "plus" ? "One more space" : "One fewer space")
    }

    private func sectionLabel(_ text: String, trailing: String?) -> some View {
        HStack {
            Text(text)
                .font(.system(size: 13, weight: .bold))
                .tracking(0.7)
                .foregroundStyle(palette.muted)
            Spacer()
            if let trailing {
                Button(trailing) {
                    MemberHaptics.tap()
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { showAllOptions.toggle() }
                }
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(palette.deep)
                .frame(minHeight: 36)
            }
        }
        .padding(.horizontal, 4)
        .padding(.top, 20)
        .padding(.bottom, 6)
    }

    private var creditTitle: String {
        if (card.availableCredits ?? 0) < quantity, card.futureMembershipPlanId != nil {
            return "Use your membership"
        }
        return "Use \(MemberFormat.credits(quantity))"
    }

    private var creditSubtitle: String {
        if let available = card.availableCredits, available >= quantity {
            return "\(available - quantity) left after this"
        }
        return "Comes off your next membership period"
    }

    private func optionPrice(_ option: MobileBookingOption) -> String {
        MemberFormat.price(option.totalPriceByQuantity?[String(quantity)] ?? option.price, currency: option.currency)
    }

    private func optionSubtitle(_ option: MobileBookingOption) -> String {
        quantity == 1
            ? NativeBookingOptionsSheet.bookingImpactLabel(option)
            : NativeBookingOptionsSheet.groupBookingImpactLabel(option, quantity: quantity)
    }

    private var confirmTitle: String {
        if usesCredit {
            return creditTitle == "Use your membership" ? "Book with membership" : "Book with \(MemberFormat.credits(quantity))"
        }
        if let selectedOption {
            return selectedOption.recurring
                ? "Join for \(optionPrice(selectedOption)) and book"
                : "Pay \(optionPrice(selectedOption)) and book"
        }
        return card.actionLabel
    }

    private func confirm() {
        didAct = true
        MemberHaptics.tap()
        Task {
            if usesCredit || card.bookingOptions.isEmpty {
                await flow.startBooking(card: card, quantity: quantity)
            } else if let selectedOption {
                await flow.startBooking(
                    card: card,
                    quantity: quantity,
                    option: selectedOption,
                    autoRenew: selectedOption.autoRenewAvailable && autoRenew,
                    savePaymentMethod: !recurringPaymentRequested && selectedOption.customerSavedMethodAvailable == true,
                    recurringConsentAccepted: recurringPaymentRequested
                )
            }
        }
    }

    // MARK: Full, or closed

    private var waitlistSection: some View {
        VStack(spacing: 0) {
            Text("This class is full. Join the waiting list and we'll tell you the moment a spot opens.")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(palette.muted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(palette.card))
                .padding(.top, 20)
            MemberSheetError(message: didAct ? store.errorMessage : nil, palette: palette)
                .padding(.top, 10)
            MemberPrimaryButton(title: "Join the waiting list", palette: palette, isWorking: flow.isWorking) {
                didAct = true
                MemberHaptics.tap()
                Task { await flow.joinWaitlist(card: card) }
            }
            .padding(.top, 14)
        }
    }

    private var closedSection: some View {
        VStack(spacing: 0) {
            Text(card.isOnWaitlist
                 ? "You're on the waiting list. We'll tell you the moment a spot opens."
                 : (card.bookingActionDescription ?? card.actionLabel))
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(palette.deep)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(palette.soft))
                .padding(.top, 20)
            MemberPrimaryButton(title: "Done", palette: palette, action: onClose)
                .padding(.top, 14)
        }
    }

    private func doneView(_ outcome: MemberCheckoutFlow.Outcome) -> some View {
        var total = store.snapshot?.totalCredits ?? 0
        // Where credits belong to one location, count the ones for this class's location.
        if store.snapshot?.locationScopedCredits == true, let locationId = card.locationId {
            total = store.snapshot?.creditBalances.first(where: { $0.locationId == locationId })?.credits ?? 0
        }
        let when = "\(MemberFormat.day(card.startsAt)) at \(MemberFormat.time(card.startsAt))"
        return MemberDoneView(
            title: outcome == .waitlisted ? "You're on the list" : "You're in",
            line1: card.title,
            line2: outcome == .waitlisted
                ? "\(when). We'll tell you the moment a spot opens."
                : "\(when) · \(card.locationName)",
            pill: outcome == .waitlisted ? nil : (total > 0 ? "\(MemberFormat.credits(total)) left" : nil),
            palette: palette,
            onDone: onClose
        )
    }
}

// MARK: - One thing to buy

struct MemberPurchaseSheet: View {
    let offer: NativeBookingOffer
    let palette: MemberPalette
    let theme: StudioTheme
    @ObservedObject var store: ClientBookingsStore
    @StateObject private var flow: MemberCheckoutFlow
    /// A discount code from a scanned QR code; checked against this purchase before paying.
    let discountCode: String?
    let onDiscountUsed: () -> Void
    let onClose: () -> Void
    private let discountClient: NativeSpecialOfferClientProtocol

    @State private var autoRenew = false
    @State private var didAct = false
    @State private var discount: MobilePromotionPreview?
    @State private var discountAttemptID: String?
    @State private var discountProblem: String?
    @State private var checkingDiscount = false

    init(
        offer: NativeBookingOffer,
        palette: MemberPalette,
        theme: StudioTheme,
        store: ClientBookingsStore,
        context: NativeAuthenticatedContext,
        availableDate: Date,
        discountCode: String? = nil,
        onDiscountUsed: @escaping () -> Void = {},
        discountClient: NativeSpecialOfferClientProtocol = NativeSpecialOfferClient(),
        onClose: @escaping () -> Void
    ) {
        self.offer = offer
        self.palette = palette
        self.theme = theme
        self.store = store
        self.discountCode = discountCode
        self.onDiscountUsed = onDiscountUsed
        self.discountClient = discountClient
        self.onClose = onClose
        _flow = StateObject(wrappedValue: MemberCheckoutFlow(store: store, context: context, availableDate: availableDate))
    }

    private var recurringPaymentRequested: Bool {
        offer.option.recurring || (offer.option.autoRenewAvailable && autoRenew)
    }

    /// The price to pay: the server's discounted price when a scanned code was accepted.
    private var priceText: String {
        if let discount {
            return MemberFormat.price(MemberDiscountLogic.amount(discount.finalAmountMinor, currency: offer.option.currency), currency: offer.option.currency)
        }
        return MemberFormat.price(offer.option.price, currency: offer.option.currency)
    }

    /// Checks the scanned code against this purchase (nothing is held or charged).
    private func checkDiscount() async {
        guard let discountCode, discount == nil, discountProblem == nil,
              let body = MemberDiscountLogic.previewBody(code: discountCode, offer: offer) else { return }
        checkingDiscount = true
        defer { checkingDiscount = false }
        do {
            discount = try await discountClient.previewDiscount(baseURL: flow.context.baseURL, bearerToken: flow.context.token, body: body)
            discountAttemptID = MemberDiscountLogic.newAttemptID()
        } catch {
            let reason = (error as? LocalizedError)?.errorDescription ?? "It couldn't be checked."
            discountProblem = "Code \(discountCode) can't be used for this. \(reason)"
        }
    }

    private var purchaseExtras: MobileCreditPurchaseExtras {
        guard let discount, let discountAttemptID else { return MobileCreditPurchaseExtras() }
        return MobileCreditPurchaseExtras(promotionCode: discount.code, promotionAttemptId: discountAttemptID)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if flow.outcome != nil {
                let total = store.snapshot?.totalCredits ?? 0
                MemberDoneView(
                    title: "All set",
                    line1: offer.option.label,
                    line2: "Ready to use at \(offer.locationName).",
                    pill: total > 0 ? "You have \(MemberFormat.credits(total))" : nil,
                    palette: palette,
                    onDone: onClose
                )
            } else {
                Text(offer.option.recurring ? "MEMBERSHIP" : (offer.option.bookingType == "single" ? "SINGLE CLASS" : "CLASS PACK"))
                    .font(.system(size: 13, weight: .bold))
                    .tracking(0.7)
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 4)
                Text(offer.option.label)
                    .font(.system(size: 28, weight: .heavy))
                    .tracking(-0.9)
                    .foregroundStyle(palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 4)
                    .padding(.top, 6)
                if !offer.option.description.isEmpty {
                    Text(offer.option.description)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 4)
                        .padding(.top, 8)
                }

                VStack(spacing: 0) {
                    if let discount {
                        detailRow(MemberFormat.credits(offer.option.credits), value: MemberFormat.price(offer.option.price, currency: offer.option.currency), strong: false)
                        Divider().overlay(palette.line)
                        detailRow(
                            "Code \(discount.code)",
                            value: "−" + MemberFormat.price(MemberDiscountLogic.amount(discount.discountAmountMinor, currency: offer.option.currency), currency: offer.option.currency),
                            strong: false
                        )
                        Divider().overlay(palette.line)
                        detailRow("Total today", value: priceText, strong: true)
                    } else {
                        detailRow(MemberFormat.credits(offer.option.credits), value: priceText, strong: true)
                    }
                    Divider().overlay(palette.line)
                    detailRow("Use at", value: offer.locationName, strong: false)
                }
                .padding(.horizontal, 18)
                .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(palette.card))
                .padding(.top, 18)

                Text("The credits are added to your account after payment. No class is booked now: choose one whenever you're ready.")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 4)
                    .padding(.top, 12)

                if offer.option.autoRenewAvailable {
                    Toggle("Automatically refill this pack", isOn: $autoRenew)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.ink)
                        .tint(palette.deep)
                        .padding(.horizontal, 4)
                        .padding(.top, 12)
                }

                MemberConsentBlock(
                    recurringPaymentRequested: recurringPaymentRequested,
                    savedMethodAvailable: offer.option.customerSavedMethodAvailable == true,
                    palette: palette
                )
                .padding(.top, 12)

                if let discountProblem {
                    Text(discountProblem + " You can still buy it at the full price.")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(palette.warn)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 4)
                        .padding(.top, 10)
                }

                MemberSheetError(message: didAct ? store.errorMessage : nil, palette: palette)
                    .padding(.top, 10)

                MemberPrimaryButton(
                    title: offer.option.recurring ? "Join for \(priceText)" : "Pay \(priceText)",
                    palette: palette,
                    isWorking: flow.isWorking || checkingDiscount,
                    isDisabled: checkingDiscount
                ) {
                    didAct = true
                    MemberHaptics.tap()
                    let extras = purchaseExtras
                    Task {
                        await flow.startCreditPurchase(
                            offer: offer,
                            autoRenew: offer.option.autoRenewAvailable && autoRenew,
                            savePaymentMethod: !recurringPaymentRequested && offer.option.customerSavedMethodAvailable == true,
                            recurringConsentAccepted: recurringPaymentRequested,
                            extras: extras
                        )
                    }
                }
                .padding(.top, 14)
            }
        }
        .task { await checkDiscount() }
        .onChange(of: flow.outcome) { _, outcome in
            if outcome != nil, discount != nil { onDiscountUsed() }
        }
        .modifier(MemberSheetChrome(palette: palette))
        .modifier(MemberCheckoutCovers(flow: flow, theme: theme))
        .interactiveDismissDisabled(flow.isWorking)
    }

    private func detailRow(_ label: String, value: String, strong: Bool) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(palette.ink)
            Spacer()
            Text(value)
                .font(.system(size: strong ? 24 : 16, weight: strong ? .heavy : .semibold))
                .foregroundStyle(strong ? palette.ink : palette.muted)
        }
        .padding(.vertical, 16)
    }
}
#endif

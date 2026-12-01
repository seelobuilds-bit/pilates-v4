import Foundation

/// Plain rules for buying a gift voucher in the app. The payment is the Shop's own purchase path
/// (`ClientBookingsStore.purchaseCredits` with a gift recipient, which calls the booking page's own
/// `create-credit-purchase-intent` with `purchaseFor: "gift"`); the server re-checks every rule here.
public enum MemberGiftLogic {
    public static let messageLimit = 500
    private static let nameLimit = 100

    /// The server's in-app gift settings, or nil (older server, or gifts off): then the app links out.
    public static func settings(in snapshot: ClientBookingsSnapshot?) -> MobileInAppGiftVouchers? {
        guard
            let settings = snapshot?.bookingSettings,
            settings.giftVouchersEnabled == true,
            let gifts = settings.inAppGiftVouchers,
            gifts.inApp,
            gifts.singleCredits || gifts.classPacks
        else { return nil }
        return gifts
    }

    /// Single credits and class packs the studio lets members gift. Never a membership, intro offer or refill.
    public static func giftableOffers(in snapshot: ClientBookingsSnapshot?) -> [NativeBookingOffer] {
        guard let snapshot, let gifts = settings(in: snapshot) else { return [] }
        return snapshot.availableOffers
            .filter { offer in
                guard !offer.option.recurring else { return false }
                switch offer.option.bookingType {
                case "single": return gifts.singleCredits
                case "pack": return gifts.classPacks
                default: return false
                }
            }
            .sorted { first, second in
                if first.locationName != second.locationName { return first.locationName < second.locationName }
                if first.option.credits != second.option.credits { return first.option.credits < second.option.credits }
                return first.option.price < second.option.price
            }
    }

    /// Trimmed the way the server stores it. The message is dropped when the studio doesn't allow one.
    public static func cleaned(_ recipient: MobileGiftRecipient, allowMessage: Bool) -> MobileGiftRecipient {
        func name(_ value: String) -> String {
            value.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        }
        return MobileGiftRecipient(
            firstName: name(recipient.firstName),
            lastName: name(recipient.lastName),
            email: recipient.email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
            message: allowMessage ? recipient.message.trimmingCharacters(in: .whitespacesAndNewlines) : ""
        )
    }

    /// What still needs filling in before the summary, in plain words. Nil when ready.
    public static func problem(_ recipient: MobileGiftRecipient, allowMessage: Bool, ownEmail: String? = nil) -> String? {
        let clean = cleaned(recipient, allowMessage: allowMessage)
        if clean.firstName.isEmpty { return "Add their first name." }
        if clean.firstName.count > nameLimit { return "Their first name is too long." }
        if clean.lastName.isEmpty { return "Add their last name." }
        if clean.lastName.count > nameLimit { return "Their last name is too long." }
        if clean.email.range(of: #"^\S+@\S+\.\S+$"#, options: .regularExpression) == nil || clean.email.count > 320 {
            return "Add a valid email address for them."
        }
        if let ownEmail, clean.email == ownEmail.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            return "That's your own email. To buy credits for yourself, use the Shop."
        }
        if clean.message.count > messageLimit { return "Keep the message to \(messageLimit) characters." }
        return nil
    }

    /// One payment attempt per gift and recipient: Pay again for the same gift reuses the same
    /// checkout instead of charging twice; changing who it's for starts a fresh one.
    public static func attemptKey(offerID: String, recipient: MobileGiftRecipient) -> String {
        let text = [offerID, recipient.firstName, recipient.lastName, recipient.email, recipient.message]
            .joined(separator: "\u{1F}")
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in text.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x100000001b3
        }
        return "gift-purchase:\(offerID):" + String(format: "%016llx", hash)
    }

    /// "They have 90 days to claim it." when the studio set a claim window.
    public static func claimWindowText(_ days: Int?) -> String? {
        guard let days, days > 0 else { return nil }
        return "They have \(days) day\(days == 1 ? "" : "s") to claim it."
    }
}

#if canImport(SwiftUI)
import SwiftUI

/// Buy a gift voucher without leaving the app: pick what to give, who it's for, check the summary,
/// then pay with the Shop's own Stripe sheet / secure payment page (`MemberCheckoutFlow`).
/// The studio emails the recipient a link to claim the credits, as when it's bought on the booking page.
struct MemberGiftSheet: View {
    private enum Step { case choose, details, review }

    let offers: [NativeBookingOffer]
    let settings: MobileInAppGiftVouchers
    let ownEmail: String?
    let palette: MemberPalette
    let theme: StudioTheme
    @ObservedObject var store: ClientBookingsStore
    @StateObject private var flow: MemberCheckoutFlow
    let onClose: () -> Void

    @State private var step: Step = .choose
    @State private var offerID: String?
    @State private var firstName = ""
    @State private var lastName = ""
    @State private var email = ""
    @State private var message = ""
    @State private var showProblem = false
    @State private var didAct = false
    @State private var paidRecipient: MobileGiftRecipient?

    init(
        offers: [NativeBookingOffer],
        settings: MobileInAppGiftVouchers,
        ownEmail: String?,
        palette: MemberPalette,
        theme: StudioTheme,
        store: ClientBookingsStore,
        context: NativeAuthenticatedContext,
        availableDate: Date,
        onClose: @escaping () -> Void
    ) {
        self.offers = offers
        self.settings = settings
        self.ownEmail = ownEmail
        self.palette = palette
        self.theme = theme
        self.store = store
        self.onClose = onClose
        _offerID = State(initialValue: offers.count == 1 ? offers.first?.id : nil)
        _flow = StateObject(wrappedValue: MemberCheckoutFlow(store: store, context: context, availableDate: availableDate))
    }

    private var offer: NativeBookingOffer? { offers.first { $0.id == offerID } }
    private var manyPlaces: Bool { Set(offers.map(\.locationId)).count > 1 }
    private var recipient: MobileGiftRecipient {
        MemberGiftLogic.cleaned(
            MobileGiftRecipient(firstName: firstName, lastName: lastName, email: email, message: message),
            allowMessage: settings.personalMessage
        )
    }
    private var problem: String? {
        MemberGiftLogic.problem(recipient, allowMessage: settings.personalMessage, ownEmail: ownEmail)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if flow.outcome != nil, let offer {
                let sentTo = paidRecipient ?? recipient
                MemberDoneView(
                    title: "Gift sent",
                    line1: "\(offer.option.label) for \(sentTo.firstName)",
                    line2: store.lastGiftDelivered == false
                        ? "Your payment went through. The studio will send the gift email to them shortly."
                        : "We've emailed \(sentTo.email) a link to claim it.",
                    pill: nil,
                    palette: palette,
                    onDone: onClose
                )
            } else {
                switch step {
                case .choose: chooseStep
                case .details: detailsStep
                case .review: reviewStep
                }
            }
        }
        .modifier(MemberSheetChrome(palette: palette))
        .modifier(MemberCheckoutCovers(flow: flow, theme: theme))
        .interactiveDismissDisabled(flow.isWorking)
    }

    // MARK: Steps

    private var chooseStep: some View {
        VStack(alignment: .leading, spacing: 0) {
            header(kicker: "GIFT VOUCHER", title: "Choose a gift", sub: "They claim the credits with their email, then book their own classes.")
            VStack(spacing: 8) {
                ForEach(offers) { entry in
                    MemberChoiceRow(
                        title: entry.option.label,
                        subtitle: [
                            MemberFormat.credits(entry.option.credits),
                            MemberFormat.price(entry.option.price, currency: entry.option.currency),
                            manyPlaces ? entry.locationName : nil,
                        ].compactMap { $0 }.joined(separator: " · "),
                        isSelected: entry.id == offerID,
                        palette: palette
                    ) {
                        MemberHaptics.select()
                        offerID = entry.id
                    }
                }
            }
            .padding(.top, 16)
            MemberPrimaryButton(title: "Next", palette: palette, isDisabled: offer == nil) {
                MemberHaptics.tap()
                step = .details
            }
            .padding(.top, 16)
        }
    }

    private var detailsStep: some View {
        VStack(alignment: .leading, spacing: 0) {
            header(kicker: "GIFT VOUCHER", title: "Who is it for?", sub: "They'll need this email address to claim the gift.")
            VStack(spacing: 10) {
                field("Their first name", text: $firstName, kind: .name)
                field("Their last name", text: $lastName, kind: .name)
                field("Their email", text: $email, kind: .email)
                if settings.personalMessage {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("A message (optional)")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(palette.muted)
                        TextField("", text: $message, axis: .vertical)
                            .lineLimit(3...6)
                            .font(.system(size: 17, weight: .semibold))
                            .foregroundStyle(palette.ink)
                            .accessibilityLabel("A message (optional)")
                            .onChange(of: message) { _, value in
                                if value.count > MemberGiftLogic.messageLimit {
                                    message = String(value.prefix(MemberGiftLogic.messageLimit))
                                }
                            }
                        Text("\(message.count)/\(MemberGiftLogic.messageLimit)")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(palette.muted)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.card))
                }
            }
            .padding(.top, 16)
            MemberSheetError(message: showProblem ? problem : nil, palette: palette)
                .padding(.top, 10)
            MemberPrimaryButton(title: "Review gift", palette: palette) {
                MemberHaptics.tap()
                if problem == nil {
                    showProblem = false
                    step = .review
                } else {
                    showProblem = true
                }
            }
            .padding(.top, 14)
            backButton("Back") { step = .choose }
        }
    }

    @ViewBuilder
    private var reviewStep: some View {
        if let offer {
            let price = MemberFormat.price(offer.option.price, currency: offer.option.currency)
            let who = recipient
            VStack(alignment: .leading, spacing: 0) {
                header(kicker: "CHECK YOUR GIFT", title: offer.option.label, sub: nil)
                VStack(spacing: 0) {
                    summaryRow("For", "\(who.firstName) \(who.lastName)")
                    summaryRow("Sent to", who.email)
                    summaryRow("What they get", MemberFormat.credits(offer.option.credits))
                    summaryRow("Use at", offer.locationName)
                    if !who.message.isEmpty {
                        summaryRow("Your message", who.message)
                    }
                    Divider().overlay(palette.line)
                    HStack(alignment: .firstTextBaseline) {
                        Text("Total today")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(palette.ink)
                        Spacer()
                        Text(price)
                            .font(.system(size: 24, weight: .heavy))
                            .foregroundStyle(palette.ink)
                    }
                    .padding(.vertical, 16)
                }
                .padding(.horizontal, 18)
                .padding(.top, 6)
                .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(palette.card))
                .padding(.top, 18)

                VStack(alignment: .leading, spacing: 6) {
                    Text("One payment, nothing more")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(palette.ink)
                    Text(
                        "You pay \(price) once by card without leaving the app. Your card is not saved and nothing renews. After payment we email \(who.firstName) a link to claim the credits."
                            + (MemberGiftLogic.claimWindowText(settings.claimExpiresAfterDays).map { " " + $0 } ?? "")
                    )
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.card))
                .padding(.top, 12)

                MemberSheetError(message: didAct ? store.errorMessage : nil, palette: palette)
                    .padding(.top, 10)

                MemberPrimaryButton(title: "Pay \(price)", palette: palette, isWorking: flow.isWorking) {
                    didAct = true
                    paidRecipient = who
                    MemberHaptics.tap()
                    Task {
                        await flow.startCreditPurchase(
                            offer: offer,
                            autoRenew: false,
                            savePaymentMethod: false,
                            recurringConsentAccepted: false,
                            gift: who
                        )
                    }
                }
                .padding(.top, 14)
                if !flow.isWorking {
                    backButton("Change details") { step = .details }
                }
            }
        }
    }

    // MARK: Pieces

    private enum FieldKind { case name, email }

    private func field(_ label: String, text: Binding<String>, kind: FieldKind) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(palette.muted)
            TextField("", text: text)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(palette.ink)
                .autocorrectionDisabled()
                .accessibilityLabel(label)
#if os(iOS)
                .textInputAutocapitalization(kind == .email ? .never : .words)
                .keyboardType(kind == .email ? .emailAddress : .default)
                .textContentType(nil)
#endif
                .padding(.vertical, 6)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(palette.card))
    }

    private func header(kicker: String, title: String, sub: String?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(kicker)
                .font(.system(size: 13, weight: .bold))
                .tracking(0.7)
                .foregroundStyle(palette.muted)
            Text(title)
                .font(.system(size: 28, weight: .heavy))
                .tracking(-0.9)
                .foregroundStyle(palette.ink)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 6)
                .accessibilityAddTraits(.isHeader)
            if let sub {
                Text(sub)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 8)
            }
        }
        .padding(.horizontal, 4)
    }

    private func summaryRow(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(label)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(palette.muted)
            Spacer(minLength: 0)
            Text(value)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(palette.ink)
                .multilineTextAlignment(.trailing)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 10)
    }

    private func backButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .font(.system(size: 16, weight: .semibold))
            .foregroundStyle(palette.deep)
            .frame(maxWidth: .infinity, minHeight: 48)
    }
}
#endif

#if canImport(SwiftUI)
import Foundation
import SwiftUI
#if canImport(Combine)
import Combine
#endif
#if os(iOS)
import UIKit
import WebKit
#endif

private extension View {
    @ViewBuilder
    func nativeFullScreenCover<Item: Identifiable, Content: View>(
        item: Binding<Item?>,
        onDismiss: (() -> Void)? = nil,
        @ViewBuilder content: @escaping (Item) -> Content
    ) -> some View {
#if os(iOS)
        fullScreenCover(item: item, onDismiss: onDismiss, content: content)
#else
        sheet(item: item, onDismiss: onDismiss, content: content)
#endif
    }
}

#if os(iOS)
struct NativeSecureCheckoutSheet: Identifiable {
    let id: String
    let url: URL
}

private struct NativeSecureCheckoutView: UIViewControllerRepresentable {
    let url: URL
    let onFinished: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onFinished: onFinished)
    }

    func makeUIViewController(context: Context) -> UIViewController {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.keyboardDismissMode = .interactive
        webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy))

        let viewController = UIViewController()
        viewController.view.backgroundColor = .systemBackground
        let activityIndicator = UIActivityIndicatorView(style: .medium)
        activityIndicator.startAnimating()
        context.coordinator.activityIndicator = activityIndicator
        webView.translatesAutoresizingMaskIntoConstraints = false
        activityIndicator.translatesAutoresizingMaskIntoConstraints = false
        viewController.view.addSubview(webView)
        viewController.view.addSubview(activityIndicator)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: viewController.view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: viewController.view.trailingAnchor),
            webView.topAnchor.constraint(equalTo: viewController.view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: viewController.view.bottomAnchor),
            activityIndicator.centerXAnchor.constraint(equalTo: viewController.view.centerXAnchor),
            activityIndicator.centerYAnchor.constraint(equalTo: viewController.view.centerYAnchor),
        ])
        return viewController
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        private let onFinished: () -> Void
        weak var activityIndicator: UIActivityIndicatorView?

        init(onFinished: @escaping () -> Void) {
            self.onFinished = onFinished
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
        ) {
            guard let destination = navigationAction.request.url else {
                decisionHandler(.cancel)
                return
            }
            if destination.scheme?.lowercased() == "current-checkout" {
                decisionHandler(.cancel)
                onFinished()
                return
            }
            guard destination.scheme?.lowercased() == "https" else {
                decisionHandler(.cancel)
                return
            }
            let query = URLComponents(url: destination, resolvingAgainstBaseURL: false)?.queryItems
            if query?.contains(where: { $0.name == "provider_checkout_status" }) == true {
                decisionHandler(.cancel)
                onFinished()
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            activityIndicator?.stopAnimating()
        }

        func webView(
            _ webView: WKWebView,
            didFail navigation: WKNavigation!,
            withError error: Error
        ) {
            activityIndicator?.stopAnimating()
        }

        func webView(
            _ webView: WKWebView,
            didFailProvisionalNavigation navigation: WKNavigation!,
            withError error: Error
        ) {
            activityIndicator?.stopAnimating()
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if navigationAction.targetFrame == nil,
               let destination = navigationAction.request.url
            {
                webView.load(URLRequest(url: destination))
            }
            return nil
        }
    }
}

struct NativeSecureCheckoutContainer: View {
    let presentation: NativeSecureCheckoutSheet
    let theme: StudioTheme
    let onClose: () -> Void
    let onFinished: () -> Void

    var body: some View {
        NavigationStack {
            NativeSecureCheckoutView(
                url: presentation.url,
                onFinished: onFinished
            )
            .navigationTitle("Secure payment")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: onClose)
                }
            }
        }
        .tint(Color(studioHex: theme.primaryColorHex))
        .background(Color(uiColor: .systemBackground))
    }
}
#endif
#if canImport(StripePaymentSheet)
import StripePaymentSheet
#endif

public struct NativeAuthenticatedContext: Sendable {
    public let baseURL: URL
    public let token: String
    public let studioSubdomain: String
    public let applePayConfiguration: NativeApplePayConfiguration?

    public init(
        baseURL: URL,
        token: String,
        studioSubdomain: String = "",
        applePayConfiguration: NativeApplePayConfiguration? = nil
    ) {
        self.baseURL = baseURL
        self.token = token
        self.studioSubdomain = studioSubdomain
        self.applePayConfiguration = applePayConfiguration
    }
}

#if os(iOS) && canImport(StripePaymentSheet)
struct NativeStripePaymentSheetView: UIViewControllerRepresentable {
    let payload: MobileBookingPaymentSheet
    let applePayConfiguration: NativeApplePayConfiguration?
    let onCompletion: (PaymentSheetResult) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(
            payload: payload,
            applePayConfiguration: applePayConfiguration,
            onCompletion: onCompletion
        )
    }

    func makeUIViewController(context: Context) -> UIViewController {
        let viewController = UIViewController()
        DispatchQueue.main.async {
            context.coordinator.present(from: viewController)
        }
        return viewController
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}

    final class Coordinator {
        private var didPresent = false
        private let paymentSheet: PaymentSheet
        private let onCompletion: (PaymentSheetResult) -> Void

        init(
            payload: MobileBookingPaymentSheet,
            applePayConfiguration: NativeApplePayConfiguration?,
            onCompletion: @escaping (PaymentSheetResult) -> Void
        ) {
            STPAPIClient.shared.publishableKey = payload.publishableKey
            STPAPIClient.shared.stripeAccount = payload.connectedAccountId.isEmpty
                ? nil
                : payload.connectedAccountId
            var configuration = PaymentSheet.Configuration()
            configuration.merchantDisplayName = payload.merchantDisplayName
            if
                let customerId = payload.customerId,
                let customerSessionClientSecret = payload.customerSessionClientSecret
            {
                configuration.customer = .init(
                    id: customerId,
                    customerSessionClientSecret: customerSessionClientSecret
                )
            } else if
                let customerId = payload.customerId,
                let ephemeralKeySecret = payload.customerEphemeralKeySecret
            {
                configuration.customer = .init(
                    id: customerId,
                    ephemeralKeySecret: ephemeralKeySecret
                )
            }
            configuration.allowsDelayedPaymentMethods = false
            configuration.returnURL = payload.returnUrl
            if
                let applePayConfiguration,
                let merchantCountryCode = applePayConfiguration.countryCode(
                    forCurrency: payload.currency
                )
            {
                configuration.applePay = .init(
                    merchantId: applePayConfiguration.merchantIdentifier,
                    merchantCountryCode: merchantCountryCode
                )
            }
            paymentSheet = PaymentSheet(
                paymentIntentClientSecret: payload.paymentIntentClientSecret,
                configuration: configuration
            )
            self.onCompletion = onCompletion
        }

        func present(from viewController: UIViewController) {
            guard !didPresent else { return }
            didPresent = true
            paymentSheet.present(from: viewController, completion: onCompletion)
        }
    }
}
#endif

public struct NativeBookingOptionsSheet: View {
    public let card: NativeBookingCard
    public let theme: StudioTheme
    public let onConfirm: (MobileBookingOption, Bool, Bool, Bool) -> Void
    public let quantity: Int

    @Environment(\.dismiss) private var dismiss
    @State private var selectedOptionID: String
    @State private var expandedCategory: String?
    @State private var autoRenew = false

    public init(
        card: NativeBookingCard,
        theme: StudioTheme,
        quantity: Int = 1,
        onConfirm: @escaping (MobileBookingOption, Bool, Bool, Bool) -> Void
    ) {
        self.card = card
        self.quantity = quantity
        self.theme = theme
        self.onConfirm = onConfirm
#if DEBUG
        let screenshotOption = ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_BOOKING_OPTION"]
            .flatMap { optionID in card.bookingOptions.first(where: { $0.id == optionID }) }
#else
        let screenshotOption: MobileBookingOption? = nil
#endif
        let initial =
            screenshotOption ??
            card.bookingOptions.first(where: \.isDefault) ??
            card.bookingOptions.first
        _selectedOptionID = State(initialValue: initial?.id ?? "")
        _expandedCategory = State(
            initialValue: initial.flatMap { selected in
                card.bookingOptions.filter { $0.bookingType == selected.bookingType }.count > 1
                    ? selected.bookingType
                    : nil
            }
        )
    }

    private var selectedOption: MobileBookingOption? {
        card.bookingOptions.first(where: { $0.id == selectedOptionID })
    }

    private var recurringPaymentRequested: Bool {
        selectedOption?.recurring == true ||
        (selectedOption?.autoRenewAvailable == true && autoRenew)
    }

    private var canConfirm: Bool {
        selectedOption != nil && (quantity == 1 || selectedOption?.totalPriceByQuantity?[String(quantity)] != nil)
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(card.title)
                            .font(.title2.weight(.semibold))
                        Text("\(card.scheduleLabel) • \(card.locationName)")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        if let availableCredits = card.availableCredits {
                            Label(
                                "\(availableCredits) credit\(availableCredits == 1 ? "" : "s") at \(card.locationName)",
                                systemImage: "ticket.fill"
                            )
                            .font(.subheadline.weight(.semibold))
                        }
                    }

                    Text("Choose how to book \(quantity) space\(quantity == 1 ? "" : "s")")
                        .font(.headline)

                    VStack(spacing: 12) {
                        ForEach(Self.categoryOrder, id: \.self) { category in
                            let options = options(in: category)
                            if !options.isEmpty {
                                categoryCard(category, options: options)
                            }
                        }
                    }

                    if let selectedOption {
                        Label(
                            quantity == 1 ? Self.bookingImpactLabel(selectedOption) : Self.groupBookingImpactLabel(selectedOption, quantity: quantity),
                            systemImage: "checkmark.circle.fill"
                        )
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(accentColor)
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(
                            RoundedRectangle(cornerRadius: 16)
                                .fill(accentColor.opacity(0.10))
                        )
                    }

                    if let selectedOption {
                        Text("Total today: \(priceLabel(selectedOption))")
                            .font(.headline)
                        if recurringPaymentRequested {
                            Text("Future renewals: \(selectedOption.price.formatted(.currency(code: selectedOption.currency))) per plan period.")
                                .font(.caption)
                        }
                    }

                    if selectedOption?.autoRenewAvailable == true {
                        Toggle("Automatically refill this pack", isOn: $autoRenew)
                            .font(.subheadline.weight(.semibold))
                    }

                    if recurringPaymentRequested {
                        VStack(alignment: .leading, spacing: 8) {
                            Label(
                                "Future payments are included",
                                systemImage: "arrow.trianglehead.2.clockwise.rotate.90"
                            )
                            .font(.subheadline.weight(.semibold))
                            Text("By continuing, you confirm: I authorise this studio to save my payment method and charge it automatically for future membership or auto-renewal payments until I cancel. I understand that cancelling stops future charges and does not reverse a completed billing period.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 16).fill(Color.secondary.opacity(0.08)))
                    } else if selectedOption?.customerSavedMethodAvailable == true {
                        VStack(alignment: .leading, spacing: 8) {
                            Label(
                                "Card saved for faster checkout",
                                systemImage: "creditcard.and.123"
                            )
                                .font(.subheadline.weight(.semibold))
                            Text("By continuing, you confirm: Save this payment method with this studio for faster future purchases. You will still choose and confirm it at checkout, and this does not authorise automatic membership or other unattended charges.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 16).fill(Color.secondary.opacity(0.08)))
                    } else {
                        Label(
                            "Pay securely by card without leaving the app. Your card will not be saved for this purchase.",
                            systemImage: "creditcard"
                        )
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }

                    Label(
                        "Continue to enter card details securely without leaving the app.",
                        systemImage: "creditcard.fill"
                    )
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .padding(20)
            }
            .navigationTitle("Book class")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(recurringPaymentRequested ? "Authorise" : "Continue") {
                        guard let selectedOption else { return }
                        onConfirm(
                            selectedOption,
                            selectedOption.autoRenewAvailable && autoRenew,
                            !recurringPaymentRequested &&
                                selectedOption.customerSavedMethodAvailable == true,
                            recurringPaymentRequested
                        )
                        dismiss()
                    }
                    .disabled(!canConfirm)
                }
            }
        }
        .tint(accentColor)
    }

    private var accentColor: Color {
        Color(studioHex: theme.primaryColorHex)
    }

    private func priceLabel(_ option: MobileBookingOption) -> String {
        (option.totalPriceByQuantity?[String(quantity)] ?? option.price).formatted(
            .currency(code: option.currency.uppercased())
                .presentation(.narrow)
        )
    }

    static func bookingImpactLabel(_ option: MobileBookingOption) -> String {
        if option.bookingType == "single" {
            return "This pays for and books 1 class now."
        }
        let remainingCredits = max(option.credits - 1, 0)
        if option.recurring {
            return "1 credit books this class now. \(remainingCredits) credit\(remainingCredits == 1 ? " remains" : "s remain") for this billing period."
        }
        return "1 credit books this class now. \(remainingCredits) credit\(remainingCredits == 1 ? " remains" : "s remain") for future bookings."
    }

    static func groupBookingImpactLabel(_ option: MobileBookingOption, quantity: Int) -> String {
        if option.bookingType == "single" {
            return "This pays for and books \(quantity) spaces now."
        }
        let planLabel = option.recurring ? "this billing period" : "future bookings"
        if option.credits >= quantity {
            let remainingCredits = option.credits - quantity
            return "\(quantity) credits book these spaces now. \(remainingCredits) credit\(remainingCredits == 1 ? " remains" : "s remain") for \(planLabel)."
        }
        let uncovered = quantity - option.credits
        return "\(option.credits) credit\(option.credits == 1 ? "" : "s") book\(option.credits == 1 ? "s" : "") \(option.credits) space\(option.credits == 1 ? "" : "s") now. The other \(uncovered) space\(uncovered == 1 ? " uses" : "s use") your existing credits first, then the single-session rate."
    }

    private static let categoryOrder = ["intro", "single", "recurring", "pack"]

    private func options(in category: String) -> [MobileBookingOption] {
        card.bookingOptions.filter { $0.bookingType == category }
    }

    private func select(_ option: MobileBookingOption) {
        selectedOptionID = option.id
        autoRenew = false
    }

    private func categoryCard(
        _ category: String,
        options: [MobileBookingOption]
    ) -> some View {
        let selectedInCategory = options.first(where: { $0.id == selectedOptionID })
        let representative = selectedInCategory ?? options.first!
        let categorySelected = selectedInCategory != nil
        let isExpanded = expandedCategory == category && options.count > 1

        return VStack(spacing: 8) {
            Button {
                select(representative)
                expandedCategory = options.count > 1
                    ? (isExpanded ? nil : category)
                    : nil
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: Self.categoryIcon(category))
                        .font(.headline)
                        .foregroundStyle(categorySelected ? .white : accentColor)
                        .frame(width: 40, height: 40)
                        .background(categorySelected ? accentColor : accentColor.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))

                    VStack(alignment: .leading, spacing: 3) {
                        Text(Self.categoryTitle(category, representative: representative, optionCount: options.count))
                            .font(.headline)
                        Text(Self.categoryDescription(category, option: representative, optionCount: options.count))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 8)
                    VStack(alignment: .trailing, spacing: 4) {
                        Text(options.count > 1 ? "Choose" : priceLabel(representative))
                            .font(.subheadline.weight(.semibold))
                        if options.count > 1 {
                            Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                                .font(.caption.weight(.semibold))
                        }
                    }
                }
                .padding(14)
                .foregroundStyle(.primary)
                .background(
                    RoundedRectangle(cornerRadius: 16)
                        .fill(categorySelected ? accentColor.opacity(0.10) : Color.secondary.opacity(0.06))
                )
                .overlay {
                    RoundedRectangle(cornerRadius: 16)
                        .stroke(categorySelected ? accentColor : Color.clear, lineWidth: 1.5)
                }
            }
            .buttonStyle(.plain)

            if isExpanded {
                VStack(spacing: 8) {
                    ForEach(options) { option in
                        Button {
                            select(option)
                        } label: {
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: selectedOptionID == option.id ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(accentColor)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(option.label)
                                        .font(.subheadline.weight(.semibold))
                                    Text(option.description)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                        .multilineTextAlignment(.leading)
                                }
                                Spacer(minLength: 8)
                                Text(priceLabel(option))
                                    .font(.subheadline.weight(.semibold))
                            }
                            .padding(12)
                            .background(
                                RoundedRectangle(cornerRadius: 13)
                                    .fill(selectedOptionID == option.id ? accentColor.opacity(0.08) : Color.clear)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(6)
                .background(Color.secondary.opacity(0.04))
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
    }

    private static func categoryTitle(
        _ category: String,
        representative: MobileBookingOption,
        optionCount: Int
    ) -> String {
        switch category {
        case "intro": return optionCount > 1 ? "Intro offer" : representative.label
        case "single": return optionCount > 1 ? "Single class" : representative.label
        case "recurring": return optionCount > 1 ? "Membership" : representative.label
        case "pack": return optionCount > 1 ? "Class pack" : representative.label
        default: return representative.label
        }
    }

    private static func categoryDescription(
        _ category: String,
        option: MobileBookingOption,
        optionCount: Int
    ) -> String {
        switch category {
        case "single": return "Pay for and book this class"
        case "recurring":
            return optionCount > 1
                ? "Choose a membership and use 1 credit now"
                : "\(option.credits) credits each billing period • use 1 now"
        case "pack":
            return optionCount > 1
                ? "Buy classes in bulk and use 1 now"
                : "\(option.credits) credits included • use 1 now"
        case "intro":
            return optionCount > 1
                ? "Choose a starter offer and use 1 credit now"
                : "\(option.credits) starter credits • use 1 now"
        default: return option.description
        }
    }

    private static func categoryIcon(_ category: String) -> String {
        switch category {
        case "recurring": return "arrow.trianglehead.2.clockwise.rotate.90"
        case "pack", "intro": return "sparkles"
        default: return "calendar"
        }
    }
}

public struct NativeBookingConfirmationSheet: View {
    public let card: NativeBookingCard
    public let theme: StudioTheme

    @Environment(\.dismiss) private var dismiss

    public init(card: NativeBookingCard, theme: StudioTheme) {
        self.card = card
        self.theme = theme
    }

    public var body: some View {
        VStack(spacing: 22) {
            Spacer(minLength: 24)

            Image(systemName: "checkmark")
                .font(.system(size: 36, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 76, height: 76)
                .background(Color(studioHex: theme.primaryColorHex))
                .clipShape(Circle())
                .accessibilityHidden(true)

            VStack(spacing: 8) {
                Text("You’re booked!")
                    .font(.largeTitle.bold())
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    .multilineTextAlignment(.center)

                Text(card.title)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    .multilineTextAlignment(.center)
            }

            VStack(alignment: .leading, spacing: 14) {
                Label(card.scheduleLabel, systemImage: "calendar")
                Label(card.teacherName, systemImage: "person.fill")
                Label(card.locationName, systemImage: "mappin.and.ellipse")
            }
            .font(.body.weight(.medium))
            .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .background(Color(studioHex: theme.surfaceColorHex))
            .overlay {
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
            }
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))

            Text("This class is now in My Classes.")
                .font(.subheadline)
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                .multilineTextAlignment(.center)

            Spacer()

            Button("Done") {
                dismiss()
            }
            .font(.headline)
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 54)
            .background(Color(studioHex: theme.primaryColorHex))
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .padding(24)
        .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityLabel("You’re booked. \(card.title), \(card.scheduleLabel), \(card.locationName).")
    }
}

private struct NativeCreditPurchaseSheet: View {
    let offer: NativeBookingOffer
    let theme: StudioTheme
    let onConfirm: (Bool, Bool, Bool) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var autoRenew = false

    init(
        offer: NativeBookingOffer,
        theme: StudioTheme,
        onConfirm: @escaping (Bool, Bool, Bool) -> Void
    ) {
        self.offer = offer
        self.theme = theme
        self.onConfirm = onConfirm
    }

    private var recurringPaymentRequested: Bool {
        offer.option.recurring ||
        (offer.option.autoRenewAvailable && autoRenew)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(offer.option.label)
                            .font(.title2.weight(.semibold))
                        Text(offer.option.description)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Label(
                                "\(offer.option.credits) credit\(offer.option.credits == 1 ? "" : "s")",
                                systemImage: "ticket.fill"
                            )
                            Spacer()
                            Text(
                                offer.option.price.formatted(
                                    .currency(code: offer.option.currency.uppercased())
                                        .presentation(.narrow)
                                )
                            )
                            .font(.headline)
                        }
                        Label(offer.locationName, systemImage: "mappin.and.ellipse")
                        Label("Use for eligible classes at this location", systemImage: "figure.pilates")
                    }
                    .font(.subheadline.weight(.medium))
                    .padding(16)
                    .background(RoundedRectangle(cornerRadius: 16).fill(Color.secondary.opacity(0.08)))

                    Text("The credits are added to your account after payment. No class is booked now—you can choose an eligible class whenever you are ready.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)

                    if offer.option.autoRenewAvailable {
                        Toggle("Automatically refill this pack", isOn: $autoRenew)
                            .font(.subheadline.weight(.semibold))
                    }

                    if recurringPaymentRequested {
                        VStack(alignment: .leading, spacing: 8) {
                            Label(
                                "Future payments are included",
                                systemImage: "arrow.trianglehead.2.clockwise.rotate.90"
                            )
                            .font(.subheadline.weight(.semibold))
                            Text("By continuing, you confirm: I authorise this studio to save my payment method and charge it automatically for future membership or auto-renewal payments until I cancel. I understand that cancelling stops future charges and does not reverse a completed billing period.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 16).fill(Color.secondary.opacity(0.08)))
                    } else if offer.option.customerSavedMethodAvailable == true {
                        VStack(alignment: .leading, spacing: 8) {
                            Label(
                                "Card saved for faster checkout",
                                systemImage: "creditcard.and.123"
                            )
                                .font(.subheadline.weight(.semibold))
                            Text("By continuing, you confirm: Save this payment method with this studio for faster future purchases. You will still choose and confirm it at checkout, and this does not authorise automatic membership or other unattended charges.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 16).fill(Color.secondary.opacity(0.08)))
                    } else {
                        Label(
                            "Pay securely by card without leaving the app. Your card will not be saved for this purchase.",
                            systemImage: "creditcard"
                        )
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }

                    Label(
                        "Continue to enter card details securely without leaving the app.",
                        systemImage: "creditcard.fill"
                    )
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .padding(20)
            }
            .navigationTitle(offer.option.recurring ? "Start membership" : "Buy credits")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(recurringPaymentRequested ? "Authorise" : "Continue") {
                        onConfirm(
                            offer.option.autoRenewAvailable && autoRenew,
                            !recurringPaymentRequested &&
                                offer.option.customerSavedMethodAvailable == true,
                            recurringPaymentRequested
                        )
                        dismiss()
                    }
                }
            }
        }
        .tint(Color(studioHex: theme.primaryColorHex))
    }
}

private struct NativeCreditOfferCatalog: Identifiable {
    let id: String
    let offers: [NativeBookingOffer]

    init(offers: [NativeBookingOffer]) {
        self.offers = offers
        id = offers.map(\.id).joined(separator: "|")
    }
}

private struct NativeCreditCatalogSheet: View {
    let offers: [NativeBookingOffer]
    let theme: StudioTheme
    let onChoose: (NativeBookingOffer) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var expandedCategory: String?

    private static let categoryOrder = ["single", "intro", "pack", "recurring"]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Simple credits for your classes")
                            .font(.title2.weight(.semibold))
                        Text("Choose what suits you. Credits are added after payment, and no class is booked until you select one.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }

                    if let locationName = offers.first?.locationName {
                        Label(locationName, systemImage: "mappin.and.ellipse")
                            .font(.subheadline.weight(.semibold))
                    }

                    VStack(spacing: 12) {
                        ForEach(Self.categoryOrder, id: \.self) { category in
                            let categoryOffers = offers.filter { $0.option.bookingType == category }
                            if !categoryOffers.isEmpty {
                                categoryCard(category, offers: categoryOffers)
                            }
                        }
                    }
                }
                .padding(20)
            }
            .navigationTitle("Get class credits")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
        .tint(accentColor)
    }

    private var accentColor: Color {
        Color(studioHex: theme.primaryColorHex)
    }

    private func categoryCard(
        _ category: String,
        offers categoryOffers: [NativeBookingOffer]
    ) -> some View {
        let first = categoryOffers[0]
        let expanded = expandedCategory == category && categoryOffers.count > 1

        return VStack(spacing: 8) {
            Button {
                if categoryOffers.count == 1 {
                    onChoose(first)
                } else {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        expandedCategory = expanded ? nil : category
                    }
                }
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: Self.icon(category))
                        .font(.headline)
                        .foregroundStyle(accentColor)
                        .frame(width: 42, height: 42)
                        .background(accentColor.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    VStack(alignment: .leading, spacing: 3) {
                        Text(Self.title(category))
                            .font(.headline)
                        Text(Self.summary(category, offers: categoryOffers))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 8)
                    if categoryOffers.count == 1 {
                        VStack(alignment: .trailing, spacing: 3) {
                            Text(Self.price(first.option))
                                .font(.subheadline.weight(.semibold))
                            Text("Choose")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(accentColor)
                        }
                    } else {
                        Image(systemName: expanded ? "chevron.up" : "chevron.down")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(accentColor)
                    }
                }
                .padding(14)
                .foregroundStyle(.primary)
                .background(Color.secondary.opacity(0.06))
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            .buttonStyle(.plain)

            if expanded {
                VStack(spacing: 8) {
                    ForEach(categoryOffers) { offer in
                        Button {
                            onChoose(offer)
                        } label: {
                            HStack(alignment: .top, spacing: 10) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(offer.option.label)
                                        .font(.subheadline.weight(.semibold))
                                    Text("\(offer.option.credits) credit\(offer.option.credits == 1 ? "" : "s") • \(offer.option.description)")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                        .multilineTextAlignment(.leading)
                                }
                                Spacer(minLength: 8)
                                VStack(alignment: .trailing, spacing: 3) {
                                    Text(Self.price(offer.option))
                                        .font(.subheadline.weight(.semibold))
                                    Text("Choose")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(accentColor)
                                }
                            }
                            .padding(12)
                            .background(Color.secondary.opacity(0.04))
                            .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    private static func title(_ category: String) -> String {
        switch category {
        case "single": return "Class credits"
        case "intro": return "Intro offers"
        case "pack": return "Class packs"
        case "recurring": return "Memberships"
        default: return "Credits"
        }
    }

    private static func summary(_ category: String, offers: [NativeBookingOffer]) -> String {
        let credits = offers.map { $0.option.credits }
        let range = credits.min().flatMap { minimum in
            credits.max().map { maximum in
                minimum == maximum ? "\(minimum)" : "\(minimum)–\(maximum)"
            }
        } ?? ""
        switch category {
        case "single": return "Buy one or more credits to use later"
        case "intro": return "Starter credits for eligible new clients"
        case "pack": return "\(range) credits to use when you choose"
        case "recurring": return "\(range) credits each billing period"
        default: return "Use for eligible classes"
        }
    }

    private static func icon(_ category: String) -> String {
        switch category {
        case "recurring": return "arrow.trianglehead.2.clockwise.rotate.90"
        case "pack", "intro": return "sparkles"
        default: return "ticket.fill"
        }
    }

    private static func price(_ option: MobileBookingOption) -> String {
        option.price.formatted(
            .currency(code: option.currency.uppercased())
                .presentation(.narrow)
        )
    }
}

struct OwnerScheduleLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerScheduleStore
    @State private var selectedSession: NativeScheduleBlock?
    @State private var selectedDate = Date()

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerScheduleStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                NativeDayNavigator(
                    selectedDate: $selectedDate,
                    theme: theme,
                    typography: typography,
                    onSelectDate: { date in
                        await store.load(date: date)
                    }
                )

                NativeStableLoadableContainer(hasLoadedContent: store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                    await store.load(date: selectedDate)
                }) {
                    if let snapshot = store.snapshot {
                        OwnerScheduleRootScreen(
                            snapshot: snapshot,
                            theme: theme,
                            typography: typography,
                            onOpenSession: { selectedSession = $0 }
                        )
                        .opacity(store.isLoading ? 0.45 : 1)
                        .refreshable { await store.load(date: selectedDate) }
                    }
                }
            }
            .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
            .navigationDestination(item: $selectedSession) { block in
                ScheduleDetailLiveScreen(
                    context: context,
                    role: .owner,
                    sessionId: block.id,
                    titleFallback: block.title,
                    theme: theme,
                    typography: typography
                )
            }
        }
        .task { if store.snapshot == nil { await store.load(date: selectedDate) } }
    }
}

struct TeacherScheduleLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherScheduleStore
    @State private var selectedSession: NativeScheduleBlock?
    @State private var selectedDate = Date()

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherScheduleStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                NativeDayNavigator(
                    selectedDate: $selectedDate,
                    theme: theme,
                    typography: typography,
                    onSelectDate: { date in
                        await store.load(date: date)
                    }
                )

                NativeStableLoadableContainer(hasLoadedContent: store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                    await store.load(date: selectedDate)
                }) {
                    if let snapshot = store.snapshot {
                        TeacherScheduleRootScreen(
                            snapshot: snapshot,
                            theme: theme,
                            typography: typography,
                            onOpenSession: { selectedSession = $0 }
                        )
                        .opacity(store.isLoading ? 0.45 : 1)
                        .refreshable { await store.load(date: selectedDate) }
                    }
                }
            }
            .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
            .navigationDestination(item: $selectedSession) { block in
                ScheduleDetailLiveScreen(
                    context: context,
                    role: .teacher,
                    sessionId: block.id,
                    titleFallback: block.title,
                    theme: theme,
                    typography: typography
                )
            }
        }
        .task { if store.snapshot == nil { await store.load(date: selectedDate) } }
    }
}

struct ScheduleDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let sessionId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ScheduleDetailStore
    @State private var cancelCandidate: MobileScheduleDetailRecentBooking?
    @State private var moveCandidate: MobileScheduleDetailRecentBooking?

    init(context: NativeAuthenticatedContext, role: AppRole, sessionId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.role = role
        self.sessionId = sessionId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ScheduleDetailStore(baseURL: context.baseURL, token: context.token, sessionId: sessionId))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if let response = store.response {
                        let session = response.session
                        NativeHeroCard(
                            eyebrow: role == .teacher ? "Teaching" : "Class details",
                            title: session.classType.name,
                            summary: "\(NativeLiveMapper.dayLabel(session.startTime)) • \(NativeLiveMapper.timeLabel(session.startTime))-\(NativeLiveMapper.timeLabel(session.endTime))",
                            theme: theme,
                            typography: typography,
                            trailingDetail: session.location.name
                        )

                        NativeSection(title: "Overview", theme: theme) {
                            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                NativeMetricPanelCard(metric: .init(id: "booked", title: "Booked", value: "\(session.bookedCount)", detail: "\(session.remainingSpots) spots left", tone: .active), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "waitlist", title: "Waitlist", value: "\(session.waitlistCount)", detail: "Capacity \(session.capacity)", tone: .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "checked-in", title: "Checked in", value: "\(session.bookingSummary.completed)", detail: "Not yet \(session.bookingSummary.confirmed + session.bookingSummary.pending)", tone: .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "cancelled", title: "Cancelled", value: "\(session.bookingSummary.cancelled)", detail: "No-shows \(session.bookingSummary.noShow)", tone: .warning), theme: theme, typography: typography)
                            }
                        }

                        NativeSection(title: "Details", theme: theme) {
                            VStack(spacing: 12) {
                                NativeProfileItemCard(item: .init(id: "teacher", label: "Teacher", value: "\(session.teacher.firstName) \(session.teacher.lastName)"), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                NativeProfileItemCard(item: .init(id: "location", label: "Location", value: session.location.name), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                NativeProfileItemCard(item: .init(id: "duration", label: "Duration", value: "\(session.classType.duration) min"), theme: theme)
                                    .environment(\.nativeTypography, typography)
                                if let notes = session.notes, !notes.isEmpty {
                                    NativeProfileItemCard(item: .init(id: "notes", label: "Notes", value: notes), theme: theme)
                                        .environment(\.nativeTypography, typography)
                                }
                            }
                        }

                        if let notice = store.noticeMessage {
                            Text(notice)
                                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                                .padding(14)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color(studioHex: theme.subtleColorHex))
                                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        }

                        if let recentBookings = response.recentBookings, !recentBookings.isEmpty {
                            NativeSection(title: "Who's booked", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(recentBookings) { booking in
                                        NativeRecentBookingCard(
                                            booking: booking,
                                            isUpdating: store.mutatingBookingId == booking.id,
                                            theme: theme,
                                            typography: typography,
                                            canChangeBooking: response.canChangeBookings == true,
                                            onStatusChange: { status in
                                                await store.updateAttendance(bookingId: booking.id, status: status)
                                            },
                                            onCancel: { cancelCandidate = booking },
                                            onMove: { moveCandidate = booking }
                                        )
                                    }
                                }
                            }
                        }
                    } else {
                        NativeHeroCard(
                            eyebrow: "Class detail",
                            title: titleFallback,
                            summary: "Loading class information…",
                            theme: theme,
                            typography: typography,
                            trailingDetail: nil
                        )
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(store.response?.session.classType.name ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.response == nil { await store.load() } }
        .confirmationDialog(
            "Cancel this booking?",
            isPresented: Binding(get: { cancelCandidate != nil }, set: { if !$0 { cancelCandidate = nil } }),
            titleVisibility: .visible,
            presenting: cancelCandidate
        ) { booking in
            Button("Cancel \(booking.client.firstName)'s booking", role: .destructive) {
                Task { await store.cancelBooking(bookingId: booking.id) }
            }
            Button("Keep booking", role: .cancel) {}
        } message: { _ in
            Text("Their class credit goes back to them. A card payment is not refunded automatically.")
        }
        .sheet(item: $moveCandidate) { booking in
            NativeMoveBookingSheet(store: store, booking: booking, theme: theme, typography: typography)
        }
    }
}

/// Pick another class to move a client into. Their credit moves with them (server side).
private struct NativeMoveBookingSheet: View {
    @ObservedObject var store: ScheduleDetailStore
    let booking: MobileScheduleDetailRecentBooking
    let theme: StudioTheme
    let typography: StudioTypography
    @Environment(\.dismiss) private var dismiss
    @State private var isLoading = true
    @State private var blocker: String?
    @State private var targets: [MobileStaffMoveTarget] = []
    @State private var confirmTarget: MobileStaffMoveTarget?

    private var clientName: String { "\(booking.client.firstName) \(booking.client.lastName)" }

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView().tint(Color(studioHex: theme.primaryColorHex))
                } else if let blocker {
                    Text(blocker)
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .padding(20)
                } else if targets.isEmpty {
                    Text("No class in the next four weeks has a free space for them.")
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .padding(20)
                } else {
                    List(targets) { target in
                        Button {
                            confirmTarget = target
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(target.className)
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                                Text("\(NativeLiveMapper.dayLabel(target.startTime)) • \(NativeLiveMapper.timeLabel(target.startTime))-\(NativeLiveMapper.timeLabel(target.endTime))")
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                Text("\(target.locationName) • \(target.spotsLeft) \(target.spotsLeft == 1 ? "space" : "spaces") left")
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                            }
                        }
                        .disabled(store.mutatingBookingId != nil)
                    }
                }
            }
            .navigationTitle("Move \(booking.client.firstName)")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
            .confirmationDialog(
                "Move this booking?",
                isPresented: Binding(get: { confirmTarget != nil }, set: { if !$0 { confirmTarget = nil } }),
                titleVisibility: .visible,
                presenting: confirmTarget
            ) { target in
                Button("Move to \(target.className)") {
                    Task {
                        await store.moveBooking(bookingId: booking.id, to: target)
                        dismiss()
                    }
                }
                Button("Not now", role: .cancel) {}
            } message: { target in
                Text("\(clientName) moves to \(NativeLiveMapper.dayLabel(target.startTime)) \(NativeLiveMapper.timeLabel(target.startTime)). Their credit moves with them.")
            }
        }
        .task {
            do {
                let result = try await store.loadMoveTargets(bookingId: booking.id)
                blocker = result.blocker
                targets = result.targets
            } catch {
                blocker = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
            isLoading = false
        }
    }
}

struct OwnerReportsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: OwnerReportsStore
    @State private var selectedDays = 1

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: OwnerReportsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        VStack(spacing: 0) {
            NativeQuickRangeSelector(
                selectedDays: $selectedDays,
                theme: theme,
                typography: typography,
                options: [1, 7, 30],
                onSelect: { days in
                    await store.load(days: days)
                }
            )

            NativeStableLoadableContainer(hasLoadedContent: store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load(days: selectedDays)
            }) {
                if let snapshot = store.snapshot {
                    OwnerReportsRootScreen(snapshot: snapshot, theme: theme, typography: typography)
                        .opacity(store.isLoading ? 0.45 : 1)
                        .refreshable { await store.load(days: selectedDays) }
                }
            }
        }
        .task { if store.snapshot == nil { await store.load(days: selectedDays) } }
    }
}

struct InboxLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let theme: StudioTheme
    let typography: StudioTypography
    let title: String
    let summary: String
    @StateObject private var store: InboxStore
    @State private var selectedThread: NativeConversationPreview?
    @State private var isComposingNewMessage = false

    init(
        context: NativeAuthenticatedContext,
        role: AppRole,
        theme: StudioTheme,
        typography: StudioTypography,
        title: String,
        summary: String,
        store: InboxStore? = nil
    ) {
        self.context = context
        self.role = role
        self.theme = theme
        self.typography = typography
        self.title = title
        self.summary = summary
        _store = StateObject(
            wrappedValue: store ?? InboxStore(baseURL: context.baseURL, token: context.token)
        )
    }

    var body: some View {
        NavigationStack {
            NativeStableLoadableContainer(hasLoadedContent: store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load(title: title, summary: summary)
            }) {
                InboxThreadListScreen(
                    snapshot: store.snapshot ?? InboxSnapshot(title: title, summary: summary, threads: []),
                    theme: theme,
                    typography: typography,
                    onOpenThread: { selectedThread = $0 }
                )
                .navigationDestination(item: $selectedThread) { thread in
                    InboxThreadLiveScreen(
                        context: context,
                        role: role,
                        initialThread: thread,
                        theme: theme,
                        typography: typography
                    )
                }
                .toolbar {
                    if role != .client {
                        ToolbarItem(placement: .primaryAction) {
                            Button {
                                isComposingNewMessage = true
                            } label: {
                                Label("New message", systemImage: "square.and.pencil")
                            }
                            .accessibilityIdentifier("inbox-new-message")
                        }
                    }
                }
                .sheet(isPresented: $isComposingNewMessage) {
                    InboxNewMessageSheet(context: context, theme: theme, typography: typography) { client in
                        isComposingNewMessage = false
                        // Opens their conversation; a first message starts it.
                        selectedThread = NativeConversationPreview(
                            id: client.id,
                            title: client.name,
                            preview: client.email,
                            timestampLabel: "",
                            unreadCount: 0
                        )
                    }
                }
            }
        }
        .task {
            if store.snapshot == nil, !store.isLoading {
                await store.load(title: title, summary: summary)
            }
        }
    }
}

/// Owners and instructors pick a customer to message. Shows only customers the studio's
/// "Who instructors can message" rule allows (checked on the server).
struct InboxNewMessageSheet: View {
    let theme: StudioTheme
    let typography: StudioTypography
    let onSelect: (MobileInboxClientSearchResult) -> Void
    @StateObject private var store: InboxClientSearchStore
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography, onSelect: @escaping (MobileInboxClientSearchResult) -> Void) {
        self.theme = theme
        self.typography = typography
        self.onSelect = onSelect
        _store = StateObject(wrappedValue: InboxClientSearchStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            List {
                if query.trimmingCharacters(in: .whitespacesAndNewlines).count < 2 {
                    Text("Type at least 2 letters of a name or email.")
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                } else if let errorMessage = store.errorMessage {
                    Text(errorMessage)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(.red)
                } else if store.results.isEmpty && !store.isSearching {
                    Text("No clients found.")
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                ForEach(store.results) { client in
                    Button {
                        onSelect(client)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(client.name)
                                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                            Text(client.email)
                                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        }
                    }
                }
            }
            .overlay {
                if store.isSearching && store.results.isEmpty {
                    ProgressView()
                }
            }
            .searchable(text: $query, prompt: "Find a client")
            .task(id: query) {
                // Wait for typing to pause before asking the server.
                try? await Task.sleep(nanoseconds: 300_000_000)
                guard !Task.isCancelled else { return }
                await store.search(query)
            }
            .navigationTitle("New message")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }
}

struct InboxThreadLiveScreen: View {
    let context: NativeAuthenticatedContext
    let role: AppRole
    let initialThread: NativeConversationPreview
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: InboxThreadStore
    @State private var composerText = ""
    @State private var selectedChannel: NativeInboxChannel
    @State private var subject = ""
    @FocusState private var composerFocused: Bool

    init(context: NativeAuthenticatedContext, role: AppRole, initialThread: NativeConversationPreview, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.role = role
        self.initialThread = initialThread
        self.theme = theme
        self.typography = typography
        let availableChannels: [NativeInboxChannel] = role == .client ? [.chat] : [.chat, .email, .sms]
        _selectedChannel = State(initialValue: availableChannels.first ?? .chat)
        _store = StateObject(
            wrappedValue: InboxThreadStore(
                baseURL: context.baseURL,
                token: context.token,
                role: role,
                clientId: role == .client ? nil : initialThread.id
            )
        )
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView(showsIndicators: false) {
                        VStack(alignment: .leading, spacing: 14) {
                            NativeHeroCard(
                                eyebrow: "Thread",
                                title: store.snapshot?.threadTitle ?? initialThread.title,
                                summary: store.snapshot?.threadSummary ?? initialThread.preview,
                                theme: theme,
                                typography: typography,
                                trailingDetail: nil
                            )

                            VStack(spacing: 12) {
                                ForEach(store.snapshot?.messages ?? []) { message in
                                    NativeThreadMessageBubble(message: message, theme: theme, typography: typography)
                                        .id(message.id)
                                }
                            }
                        }
                        .padding(.horizontal, 20)
                        .padding(.top, 20)
                        .padding(.bottom, 12)
                    }
                    .onChange(of: store.snapshot?.messages.last?.id) { _, latestId in
                        guard let latestId else { return }
                        withAnimation(.easeInOut(duration: 0.2)) {
                            proxy.scrollTo(latestId, anchor: .bottom)
                        }
                    }
                }

                NativeComposerBar(
                    role: role,
                    availableChannels: store.snapshot?.availableChannels ?? (role == .client ? [.chat] : [.chat, .email, .sms]),
                    selectedChannel: $selectedChannel,
                    subject: $subject,
                    message: $composerText,
                    isComposerFocused: $composerFocused,
                    isSending: store.isSending,
                    theme: theme,
                    typography: typography,
                    onSend: {
                        let succeeded = await store.send(
                            message: composerText,
                            channel: selectedChannel,
                            subject: selectedChannel == .email ? subject : nil
                        )
                        if succeeded {
                            composerText = ""
                            if selectedChannel != .email {
                                subject = ""
                            }
                        }
                    }
                )
            }
        }
        .navigationTitle(store.snapshot?.threadTitle ?? initialThread.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct ClientBookingsLiveScreen: View {
    /// The studio's booking page, opened on "buy credits as a gift" (`?gift=1`). Gift vouchers are
    /// bought on the website like a class pack, for classes taken in the studio.
    static func giftVoucherPageURL(baseURL: URL, studioSubdomain: String) -> URL? {
        let subdomain = studioSubdomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !subdomain.isEmpty, subdomain.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }) else { return nil }
        var components = URLComponents(url: baseURL.appending(path: "/\(subdomain)/book"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "gift", value: "1")]
        return components?.url
    }

    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientBookingsStore
    @StateObject private var plansStore: ClientPlansStore
    @State private var selectedDate = Date()
    @State private var selectedCreditCatalog: NativeCreditOfferCatalog?
    @State private var pendingCatalogOffer: NativeBookingOffer?
    @State private var selectedBookingOffer: NativeBookingOffer?
    @Environment(\.scenePhase) private var bookingScenePhase
    @State private var selectedSeatCard: NativeBookingCard?
    @Environment(\.nativeIncomingLinkRouter) private var incomingLinks
    @Environment(\.openURL) private var openURL
    @State private var selectedSeatQuantity = 1
    @State private var pendingSeatBookingCard: NativeBookingCard?
    @State private var selectedBookingCard: NativeBookingCard?
    @State private var pendingBookingConfirmationCard: NativeBookingCard?
    @State private var queuedBookingConfirmationCard: NativeBookingCard?
    @State private var bookingConfirmationCard: NativeBookingCard?
    @State private var paymentSheetPayload: MobileBookingPaymentSheet?
    @State private var checkoutPreparing = false
    @State private var bookingPendingCancel: NativeBookingCard?
    @State private var planPendingCancel: NativeBookingCard?
#if os(iOS)
    @State private var secureCheckoutSheet: NativeSecureCheckoutSheet?
    @State private var providerCheckoutClassSessionID: String?
    @State private var providerCheckoutCreditOfferID: String?
#endif

    init(
        context: NativeAuthenticatedContext,
        theme: StudioTheme,
        typography: StudioTypography,
        store: ClientBookingsStore? = nil,
        plansStore: ClientPlansStore? = nil
    ) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(
            wrappedValue: store ?? ClientBookingsStore(baseURL: context.baseURL, token: context.token)
        )
        _plansStore = StateObject(
            wrappedValue: plansStore ?? ClientPlansStore(baseURL: context.baseURL, token: context.token)
        )
    }

    var body: some View {
        NativeStableLoadableContainer(hasLoadedContent: store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load(availableDate: selectedDate)
        }) {
            VStack(spacing: 0) {
                ClientBookingsRootScreen(
                    snapshot: store.snapshot ?? ClientBookingsSnapshot(
                        creditSummary: "",
                        upcoming: [],
                        bookNext: []
                    ),
                    plansSnapshot: plansStore.snapshot,
                    theme: theme,
                    typography: typography,
                    mutatingCardId: store.mutatingCardId,
                    mutatingPlanId: plansStore.mutatingPlanId,
                    plansLoading: plansStore.isLoading,
                    plansErrorMessage: plansStore.errorMessage,
                    selectedDate: selectedDate,
                    onSelectDate: { date in
                        selectedDate = date
                        await store.load(availableDate: date)
                    },
                    onBrowseOffers: { offers in
                        selectedCreditCatalog = NativeCreditOfferCatalog(offers: offers)
                    },
                    onBookingAction: { card in
                        switch card.actionKind {
                        case .book:
                            selectedSeatQuantity = 1
                            if (card.remainingSpots ?? 1) > 1 {
                                selectedSeatCard = card
                            } else {
                                continueBooking(card: card)
                            }
                        case .waitlist:
                            Task { await store.joinWaitlist(classSessionId: card.id, availableDate: selectedDate) }
                        case .cancel:
                            // Ask first, like the Android app: nothing is cancelled on a single tap.
                            bookingPendingCancel = card
                        case .none:
                            break
                        }
                    },
                    onPlanAction: { plan in
                        guard plan.actionKind == .cancel else { return }
                        planPendingCancel = plan
                    },
                    onReloadPlans: {
                        Task { await plansStore.load() }
                    },
                    onOpenGiftVouchers: {
                        if let url = Self.giftVoucherPageURL(baseURL: context.baseURL, studioSubdomain: context.studioSubdomain) {
                            openURL(url)
                        }
                    }
                )
            }
        }
        .overlay {
            if checkoutPreparing {
                ZStack {
                    Color.black.opacity(0.22)
                        .ignoresSafeArea()
                    VStack(spacing: 12) {
                        ProgressView()
                            .controlSize(.large)
                        Text("Preparing secure checkout…")
                            .font(.headline)
                        Text("Keeping your class and payment details together in the app.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(24)
                    .background(.regularMaterial)
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .padding(28)
                }
            }
        }
#if canImport(Combine)
        // A scanned QR code for one class: show its day and ask before booking (never books by itself).
        .onReceive(incomingLinks?.$classRequest.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { request in
            guard let request else { return }
            incomingLinks?.classRequest = nil
            Task { await openScannedClass(request) }
        }
#endif
        .nativeFullScreenCover(item: $selectedCreditCatalog, onDismiss: {
            if let offer = pendingCatalogOffer {
                pendingCatalogOffer = nil
                selectedBookingOffer = offer
            }
        }) { catalog in
            NativeCreditCatalogSheet(offers: catalog.offers, theme: theme) { offer in
                pendingCatalogOffer = offer
                selectedCreditCatalog = nil
            }
        }
        .nativeFullScreenCover(item: $selectedBookingOffer) { offer in
            NativeCreditPurchaseSheet(offer: offer, theme: theme) { autoRenew, savePaymentMethod, recurringConsentAccepted in
                Task {
                    await startCreditPurchase(
                        offer: offer,
                        autoRenew: autoRenew,
                        savePaymentMethod: savePaymentMethod,
                        recurringConsentAccepted: recurringConsentAccepted
                    )
                }
            }
        }
        .sheet(item: $selectedSeatCard, onDismiss: {
            if let card = pendingSeatBookingCard {
                pendingSeatBookingCard = nil
                continueBooking(card: card)
            }
        }) { card in
            NavigationStack {
                Form {
                    Section {
                        Text(card.title)
                            .font(.headline)
                        Text("\(card.scheduleLabel) • \(card.locationName)")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        if let availabilityLabel = card.availabilityLabel {
                            Text(availabilityLabel)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                    Section {
                        Stepper("\(selectedSeatQuantity) space\(selectedSeatQuantity == 1 ? "" : "s")", value: $selectedSeatQuantity, in: 1...max(1, min(10, card.remainingSpots ?? 1)))
                        if canUseCredits(card, quantity: selectedSeatQuantity) {
                            Text("This booking uses \(selectedSeatQuantity) credit\(selectedSeatQuantity == 1 ? "" : "s").")
                        } else if !card.bookingOptions.isEmpty {
                            Text("Continue to choose how to pay for these spaces.")
                        } else {
                            Text("Continue to confirm these spaces.")
                        }
                    } footer: {
                        Text("Each space is a separate booking on your account. You can book up to \(max(1, min(10, card.remainingSpots ?? 1))) here.")
                    }
                }
                .navigationTitle("Book spaces")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { selectedSeatCard = nil } }
                    ToolbarItem(placement: .confirmationAction) { Button("Continue") {
                        pendingSeatBookingCard = card
                        selectedSeatCard = nil
                    } }
                }
            }
        }
        .nativeFullScreenCover(item: $selectedBookingCard, onDismiss: {
            revealQueuedBookingConfirmation()
        }) { card in
            NativeBookingOptionsSheet(card: card, theme: theme, quantity: selectedSeatQuantity) { option, autoRenew, savePaymentMethod, recurringConsentAccepted in
                Task {
                    await startBooking(
                        card: card,
                        option: option,
                        autoRenew: autoRenew,
                        savePaymentMethod: savePaymentMethod,
                        recurringConsentAccepted: recurringConsentAccepted
                    )
                }
            }
        }
#if os(iOS)
        .fullScreenCover(item: $secureCheckoutSheet, onDismiss: {
            if let offerID = providerCheckoutCreditOfferID {
                providerCheckoutCreditOfferID = nil
                pendingBookingConfirmationCard = nil
                Task {
                    _ = await store.confirmCreditProviderCheckout(
                        offerID: offerID,
                        studioSubdomain: context.studioSubdomain,
                        availableDate: selectedDate
                    )
                }
            } else if let classSessionID = providerCheckoutClassSessionID {
                providerCheckoutClassSessionID = nil
                Task {
                    let succeeded = await store.confirmProviderCheckout(
                        classSessionId: classSessionID,
                        availableDate: selectedDate
                    )
                    if succeeded, let card = pendingBookingConfirmationCard {
                        finishBookingConfirmation(for: card)
                    } else {
                        pendingBookingConfirmationCard = nil
                    }
                }
            } else {
                store.clearPendingWebCheckout()
                Task {
                    let card = pendingBookingConfirmationCard
                    await store.load(availableDate: selectedDate)
                    if
                        let card,
                        store.snapshot?.upcoming.contains(where: { $0.sessionId == card.id }) == true
                    {
                        finishBookingConfirmation(for: card)
                    } else {
                        pendingBookingConfirmationCard = nil
                    }
                }
            }
        }) { presentation in
            NativeSecureCheckoutContainer(
                presentation: presentation,
                theme: theme,
                onClose: { secureCheckoutSheet = nil },
                onFinished: { secureCheckoutSheet = nil }
            )
        }
#endif
#if os(iOS) && canImport(StripePaymentSheet)
        .fullScreenCover(item: $paymentSheetPayload, onDismiss: {
            store.clearPendingPaymentSheet()
            revealQueuedBookingConfirmation()
            Task { await store.load(availableDate: selectedDate) }
        }) { payload in
            NativeStripePaymentSheetView(
                payload: payload,
                applePayConfiguration: context.applePayConfiguration
            ) { result in
                Task { @MainActor in
                    switch result {
                    case .completed:
                        var bookingSucceeded = false
                        if store.pendingCreditPurchaseOfferID != nil {
                            _ = await store.confirmCreditPaymentSheet(
                                studioSubdomain: context.studioSubdomain,
                                paymentIntentId: payload.paymentIntentId,
                                paymentId: payload.paymentId,
                                availableDate: selectedDate
                            )
                        } else if payload.checkoutId != nil {
                            if let classSessionID = store.pendingPaymentSheetClassSessionID {
                                bookingSucceeded = await store.confirmProviderCheckout(
                                    classSessionId: classSessionID,
                                    availableDate: selectedDate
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
                                availableDate: selectedDate
                            )
                        }
                        if bookingSucceeded, let card = pendingBookingConfirmationCard {
                            finishBookingConfirmation(for: card, deferUntilCoverDismisses: true)
                        } else if store.pendingCreditPurchaseOfferID == nil {
                            pendingBookingConfirmationCard = nil
                        }
                    case .canceled:
                        store.clearPendingPaymentSheet()
                        pendingBookingConfirmationCard = nil
                    case .failed(let error):
                        store.clearPendingPaymentSheet()
                        pendingBookingConfirmationCard = nil
                        store.setPaymentError(error.localizedDescription)
                    }
                    paymentSheetPayload = nil
                }
            }
            .ignoresSafeArea()
        }
#endif
        .sheet(item: $bookingConfirmationCard) { card in
            NativeBookingConfirmationSheet(card: card, theme: theme)
        }
        .modifier(
            NativeCancelConfirmationModifier(
                booking: $bookingPendingCancel,
                plan: $planPendingCancel,
                onCancelBooking: { card in
                    Task {
                        _ = await store.cancel(
                            bookingId: card.id,
                            availableDate: selectedDate
                        )
                    }
                },
                onCancelPlan: { plan in
                    Task { _ = await plansStore.cancel(planId: plan.id) }
                }
            )
        )
        .task {
            if store.snapshot == nil {
                if !store.isLoading { await store.load(availableDate: selectedDate) }
            } else {
                // Reopening the tab re-reads the studio booking settings and availability.
                await store.load(availableDate: selectedDate, forceRefresh: true)
            }
        }
        .task {
            if plansStore.snapshot == nil, !plansStore.isLoading {
                await plansStore.load()
            }
        }
        .refreshable { await store.load(availableDate: selectedDate, forceRefresh: true) }
        .onChange(of: bookingScenePhase) { _, phase in
            if phase == .active { Task { await store.load(availableDate: selectedDate, forceRefresh: true) } }
        }
    }

    @MainActor
    private func startCreditPurchase(
        offer: NativeBookingOffer,
        autoRenew: Bool,
        savePaymentMethod: Bool,
        recurringConsentAccepted: Bool
    ) async {
        checkoutPreparing = true
        defer { checkoutPreparing = false }
        guard !context.studioSubdomain.isEmpty else {
            store.setPaymentError("The studio could not be identified safely. Please sign in again before purchasing credits.")
            return
        }
        _ = await store.purchaseCredits(
            offer: offer,
            studioSubdomain: context.studioSubdomain,
            autoRenew: autoRenew,
            savePaymentMethod: savePaymentMethod,
            recurringConsentAccepted: recurringConsentAccepted,
            availableDate: selectedDate
        )
        if let pendingPaymentSheet = store.pendingPaymentSheet {
            paymentSheetPayload = pendingPaymentSheet
        }
#if os(iOS)
        if
            let providerCheckout = store.pendingProviderCheckout,
            let hostedURL = try? providerCheckout.validatedInAppURLForCreditPurchase()
        {
            providerCheckoutClassSessionID = nil
            providerCheckoutCreditOfferID = offer.id
            secureCheckoutSheet = NativeSecureCheckoutSheet(
                id: "credit-provider-\(providerCheckout.checkoutId)",
                url: hostedURL
            )
        }
#endif
    }

    @MainActor
    private func canUseCredits(_ card: NativeBookingCard, quantity: Int) -> Bool {
        card.useCredit && ((card.availableCredits ?? 0) >= quantity || (quantity == 1 && card.futureMembershipPlanId != nil))
    }

    /// Shows the scanned class's day; if it can be booked, the "Book spaces" sheet asks to continue.
    @MainActor
    private func openScannedClass(_ request: NativeClassOpenRequest) async {
        let day = request.startsAt ?? selectedDate
        selectedDate = day
        await store.load(availableDate: day)
        guard let card = store.snapshot?.bookNext.first(where: { $0.id == request.classSessionId }),
              card.actionKind == .book else { return }
        selectedSeatQuantity = 1
        selectedSeatCard = card
    }

    /// Continues after the space count is known: credit-covered and free
    /// bookings go straight to the store, everything else chooses a payment option.
    @MainActor
    private func continueBooking(card: NativeBookingCard) {
        if !canUseCredits(card, quantity: selectedSeatQuantity) && !card.bookingOptions.isEmpty {
            selectedBookingCard = card
        } else {
            Task { await startBooking(card: card) }
        }
    }

    @MainActor
    private func startBooking(
        card: NativeBookingCard,
        option: MobileBookingOption? = nil,
        autoRenew: Bool = false,
        savePaymentMethod: Bool = false,
        recurringConsentAccepted: Bool = false
    ) async {
        checkoutPreparing = true
        defer { checkoutPreparing = false }
        pendingBookingConfirmationCard = card
        let succeeded = await store.book(
            classSessionId: card.id,
            useCredit: canUseCredits(card, quantity: selectedSeatQuantity),
            futureMembershipPlanId: card.futureMembershipPlanId,
            requireProviderCheckout: card.requireProviderCheckout,
            bookingOption: option,
            autoRenew: autoRenew,
            savePaymentMethod: savePaymentMethod,
            recurringConsentAccepted: recurringConsentAccepted,
            quantity: selectedSeatQuantity,
            availableDate: selectedDate
        )
        if succeeded {
            finishBookingConfirmation(for: card)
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
            pendingBookingConfirmationCard = nil
        }
    }

    @MainActor
    private func finishBookingConfirmation(
        for card: NativeBookingCard,
        deferUntilCoverDismisses: Bool = false
    ) {
        pendingBookingConfirmationCard = nil
        var hasActiveCover = selectedBookingCard != nil || paymentSheetPayload != nil
#if os(iOS)
        hasActiveCover = hasActiveCover || secureCheckoutSheet != nil
#endif
        if deferUntilCoverDismisses || hasActiveCover {
            queuedBookingConfirmationCard = card
        } else {
            presentBookingConfirmation(card)
        }
    }

    @MainActor
    private func revealQueuedBookingConfirmation() {
        guard let card = queuedBookingConfirmationCard else { return }
        queuedBookingConfirmationCard = nil
        presentBookingConfirmation(card)
    }

    @MainActor
    private func presentBookingConfirmation(_ card: NativeBookingCard) {
        bookingConfirmationCard = card
#if os(iOS)
        UINotificationFeedbackGenerator().notificationOccurred(.success)
#endif
    }
}

struct ClientPlansLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientPlansStore
    @State private var planPendingCancel: NativeBookingCard?

    init(
        context: NativeAuthenticatedContext,
        theme: StudioTheme,
        typography: StudioTypography,
        store: ClientPlansStore? = nil
    ) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(
            wrappedValue: store ?? ClientPlansStore(baseURL: context.baseURL, token: context.token)
        )
    }

    var body: some View {
        NativeStableLoadableContainer(hasLoadedContent: store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            PlansRootScreen(
                snapshot: store.snapshot ?? PlansSnapshot(
                    creditSummary: "",
                    statusSummary: "",
                    plans: []
                ),
                theme: theme,
                typography: typography,
                mutatingPlanId: store.mutatingPlanId,
                onPlanAction: { plan in
                    guard plan.actionKind == .cancel else { return }
                    planPendingCancel = plan
                }
            )
        }
        .modifier(
            NativeCancelConfirmationModifier(
                booking: .constant(nil),
                plan: $planPendingCancel,
                onCancelBooking: { _ in },
                onCancelPlan: { plan in
                    Task { _ = await store.cancel(planId: plan.id) }
                }
            )
        )
        .task {
            if store.snapshot == nil, !store.isLoading {
                await store.load()
            }
        }
    }
}

/// Asks before a member cancels a booking or a plan. Wording matches the Android app (NativeCancellationCopy).
struct NativeCancelConfirmationModifier: ViewModifier {
    @Binding var booking: NativeBookingCard?
    @Binding var plan: NativeBookingCard?
    let onCancelBooking: (NativeBookingCard) -> Void
    let onCancelPlan: (NativeBookingCard) -> Void

    func body(content: Content) -> some View {
        content
            .alert(
                NativeCancellationCopy.bookingTitle,
                isPresented: Binding(get: { booking != nil }, set: { if !$0 { booking = nil } }),
                presenting: booking
            ) { card in
                Button(NativeCancellationCopy.keepBooking, role: .cancel) { booking = nil }
                Button(NativeCancellationCopy.confirmBooking, role: .destructive) {
                    booking = nil
                    onCancelBooking(card)
                }
            } message: { _ in
                Text(NativeCancellationCopy.bookingMessage)
            }
            .alert(
                NativeCancellationCopy.planTitle,
                isPresented: Binding(get: { plan != nil }, set: { if !$0 { plan = nil } }),
                presenting: plan
            ) { card in
                Button(NativeCancellationCopy.keepPlan, role: .cancel) { plan = nil }
                Button(NativeCancellationCopy.confirmPlan, role: .destructive) {
                    plan = nil
                    onCancelPlan(card)
                }
            } message: { card in
                Text(card.cancelConfirmationMessage ?? NativeCancellationCopy.planMessage(kind: ""))
            }
    }
}

struct ClientVaultLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientVaultStore
    @State private var selectedCourse: NativeLibraryCard?

    init(
        context: NativeAuthenticatedContext,
        theme: StudioTheme,
        typography: StudioTypography,
        store: ClientVaultStore? = nil
    ) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(
            wrappedValue: store ?? ClientVaultStore(baseURL: context.baseURL, token: context.token)
        )
    }

    var body: some View {
        NavigationStack {
            NativeStableLoadableContainer(hasLoadedContent: store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                VaultRootScreen(
                    snapshot: store.snapshot ?? VaultSnapshot(
                        continueTitle: "",
                        continueSubtitle: "",
                        featured: [],
                        library: []
                    ),
                    theme: theme,
                    typography: typography,
                    onOpenCourse: { selectedCourse = $0 }
                )
                .navigationDestination(item: $selectedCourse) { course in
                    ClientVaultDetailLiveScreen(
                        context: context,
                        course: course,
                        theme: theme,
                        typography: typography
                    )
                }
            }
        }
        .task {
            if store.snapshot == nil, !store.isLoading {
                await store.load()
            }
        }
    }
}

struct WorkspaceLiveScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext?
    let features: FeatureAvailability
    let theme: StudioTheme
    let typography: StudioTypography
    @State private var selectedModule: NativeModuleCard?

    private var snapshot: WorkspaceSnapshot {
        NativeWorkspaceFactory.snapshot(for: role, features: features)
    }

    var body: some View {
        NavigationStack {
            WorkspaceRootScreen(
                snapshot: snapshot,
                theme: theme,
                typography: typography,
                onOpenModule: { selectedModule = $0 }
            )
            .navigationDestination(item: $selectedModule) { module in
                WorkspaceModuleLiveScreen(role: role, context: context, module: module, theme: theme, typography: typography)
            }
        }
    }
}

struct WorkspaceModuleLiveScreen: View {
    let role: AppRole
    let context: NativeAuthenticatedContext?
    let module: NativeModuleCard
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        if let context, let liveMode = liveMode {
            switch liveMode {
            case .teacherInbox:
                InboxLiveScreen(context: context, role: .teacher, theme: theme, typography: typography, title: "Inbox", summary: "Your latest conversations.")
            default:
                WorkspaceEntityListLiveScreen(context: context, module: module, mode: liveMode, theme: theme, typography: typography)
            }
        } else {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    NativeHeroCard(
                        eyebrow: "Workspace",
                        title: module.title,
                        summary: module.subtitle,
                        theme: theme,
                        typography: typography,
                        trailingDetail: module.systemImage.replacingOccurrences(of: ".fill", with: "").replacingOccurrences(of: ".", with: " ")
                    )

                    NativeSection(title: "Details", theme: theme) {
                        VStack(spacing: 12) {
                            NativeProfileItemCard(item: .init(id: "module-role", label: "For", value: roleLabel), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "module-focus", label: "About", value: module.subtitle), theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
            .navigationTitle(module.title)
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
        }
    }

    private var liveMode: WorkspaceEntityListLiveScreen.Mode? {
        switch (role, module.id) {
        case (.owner, "clients"): return .clients
        case (.owner, "teachers"): return .teachers
        case (.owner, "classes"): return .classes
        case (.owner, "locations"): return .locations
        case (.owner, "marketing"): return .marketing
        case (.owner, "leaderboards"): return .leaderboards
        case (.owner, "store"): return .store
        case (.owner, "invoices"): return .invoices
        case (.owner, "vault"): return .vault
        case (.teacher, "teacher-inbox"): return .teacherInbox
        case (.teacher, "leaderboards"): return .leaderboards
        case (.teacher, "teacher-vault"): return .teacherVault
        case (.teacher, "teacher-invoices"): return .teacherInvoices
        default: return nil
        }
    }

    private var roleLabel: String {
        switch role {
        case .owner: return "Studio owner"
        case .teacher: return "Teacher"
        case .client: return "Client"
        }
    }
}

private struct WorkspaceEntityListLiveScreen: View {
    enum Mode {
        case clients, teachers, classes, locations, marketing, leaderboards, store, invoices, vault, teacherInbox, teacherVault, teacherInvoices
    }

    private enum DetailRoute: Hashable, Identifiable {
        case client(String, String)
        case teacher(String, String)
        case classType(String, String)
        case location(String, String)
        case invoice(String, String)
        case storeProduct(String, String)
        case vaultCourse(String, String)
        case campaign(String, String)
        case automation(String, String)
        case leaderboard(String, String)

        var id: String {
            switch self {
            case let .client(id, _): return "client-\(id)"
            case let .teacher(id, _): return "teacher-\(id)"
            case let .classType(id, _): return "class-\(id)"
            case let .location(id, _): return "location-\(id)"
            case let .invoice(id, _): return "invoice-\(id)"
            case let .storeProduct(id, _): return "store-\(id)"
            case let .vaultCourse(id, _): return "vault-\(id)"
            case let .campaign(id, _): return "campaign-\(id)"
            case let .automation(id, _): return "automation-\(id)"
            case let .leaderboard(id, _): return "leaderboard-\(id)"
            }
        }

        var title: String {
            switch self {
            case let .client(_, title), let .teacher(_, title), let .classType(_, title), let .location(_, title), let .invoice(_, title), let .storeProduct(_, title), let .vaultCourse(_, title), let .campaign(_, title), let .automation(_, title), let .leaderboard(_, title):
                return title
            }
        }
    }

    let context: NativeAuthenticatedContext
    let module: NativeModuleCard
    let mode: Mode
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var entityStore: WorkspaceEntityListStore
    @StateObject private var vaultStore: TeacherVaultStore
    @StateObject private var invoiceStore: TeacherInvoicesStore
    @State private var selectedDetail: DetailRoute?
    @State private var searchText = ""

    init(context: NativeAuthenticatedContext, module: NativeModuleCard, mode: Mode, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.module = module
        self.mode = mode
        self.theme = theme
        self.typography = typography
        _entityStore = StateObject(wrappedValue: WorkspaceEntityListStore(baseURL: context.baseURL, token: context.token, moduleId: module.id))
        _vaultStore = StateObject(wrappedValue: TeacherVaultStore(baseURL: context.baseURL, token: context.token))
        _invoiceStore = StateObject(wrappedValue: TeacherInvoicesStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: isLoading, errorMessage: errorMessage, theme: theme, typography: typography, retry: {
            await load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if mode == .teacherVault {
                        let snapshot = vaultStore.snapshot ?? NativePreviewDataFactory.clientVault()
                        NativeHeroCard(
                            eyebrow: "Workspace",
                            title: "Vault",
                            summary: snapshot.continueSubtitle,
                            theme: theme,
                            typography: typography,
                            trailingDetail: countLabel(for: snapshot.library.count)
                        )

                        NativeSection(title: "Courses", theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(snapshot.library) { course in
                                    Button {
                                        selectedDetail = .vaultCourse(course.id, course.title)
                                    } label: {
                                        NativeLibraryCardView(item: course, theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    } else {
                        let snapshot = invoiceStore.snapshot ?? entityStore.snapshot ?? fallbackSnapshot
                        NativeHeroCard(
                            eyebrow: "Workspace",
                            title: snapshot.title,
                            summary: snapshot.summary,
                            theme: theme,
                            typography: typography,
                            trailingDetail: countLabel(for: snapshot.rows.count)
                        )

                        NativeSection(title: sectionTitle, theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(snapshot.rows) { row in
                                    Button {
                                        selectedDetail = detailRoute(for: row)
                                    } label: {
                                        NativeEntityListRowCard(row: row, theme: theme, typography: typography)
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(detailRoute(for: row) == nil)
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(module.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .modifier(NativeClientSearchModifier(isEnabled: mode == .clients, text: $searchText))
        .task(id: searchText) {
            // Clients are searched on the server, so anyone can be found, not just the newest few hundred.
            guard mode == .clients, entityStore.snapshot != nil || !searchText.isEmpty else { return }
            try? await Task.sleep(nanoseconds: 350_000_000)
            guard !Task.isCancelled else { return }
            await entityStore.load(search: searchText)
        }
        .navigationDestination(item: $selectedDetail) { route in
            switch route {
            case let .client(id, title):
                ClientEntityDetailLiveScreen(context: context, clientId: id, titleFallback: title, theme: theme, typography: typography)
            case let .teacher(id, title):
                TeacherEntityDetailLiveScreen(context: context, teacherId: id, titleFallback: title, theme: theme, typography: typography)
            case let .classType(id, title):
                ClassTypeEntityDetailLiveScreen(context: context, classTypeId: id, titleFallback: title, theme: theme, typography: typography)
            case let .location(id, title):
                LocationEntityDetailLiveScreen(context: context, locationId: id, titleFallback: title, theme: theme, typography: typography)
            case let .invoice(id, title):
                InvoiceEntityDetailLiveScreen(context: context, invoiceId: id, titleFallback: title, theme: theme, typography: typography)
            case let .storeProduct(id, title):
                StoreProductEntityDetailLiveScreen(context: context, studioProductId: id, titleFallback: title, theme: theme, typography: typography)
            case let .vaultCourse(id, title):
                VaultCourseEntityDetailLiveScreen(context: context, courseId: id, titleFallback: title, theme: theme, typography: typography)
            case let .campaign(id, title):
                CampaignEntityDetailLiveScreen(context: context, campaignId: id, titleFallback: title, theme: theme, typography: typography)
            case let .automation(id, title):
                AutomationEntityDetailLiveScreen(context: context, automationId: id, titleFallback: title, theme: theme, typography: typography)
            case let .leaderboard(id, title):
                LeaderboardEntityDetailLiveScreen(context: context, leaderboardId: id, titleFallback: title, theme: theme, typography: typography)
            }
        }
        .task { await loadIfNeeded() }
    }

    private var isLoading: Bool {
        switch mode {
        case .teacherVault: return vaultStore.isLoading
        case .teacherInvoices: return invoiceStore.isLoading
        default: return entityStore.isLoading
        }
    }

    private var errorMessage: String? {
        switch mode {
        case .teacherVault: return vaultStore.errorMessage
        case .teacherInvoices: return invoiceStore.errorMessage
        default: return entityStore.errorMessage
        }
    }

    private func load() async {
        switch mode {
        case .teacherVault:
            await vaultStore.load()
        case .teacherInvoices:
            await invoiceStore.load()
        default:
            await entityStore.load(search: mode == .clients ? searchText : "")
        }
    }

    private func loadIfNeeded() async {
        switch mode {
        case .teacherVault:
            if vaultStore.snapshot == nil { await vaultStore.load() }
        case .teacherInvoices:
            if invoiceStore.snapshot == nil { await invoiceStore.load() }
        case .clients, .teachers, .classes, .locations, .marketing, .leaderboards, .store, .invoices, .vault, .teacherInbox:
            if entityStore.snapshot == nil { await entityStore.load() }
        }
    }

    private var fallbackSnapshot: NativeEntityListSnapshot {
        NativeEntityListSnapshot(title: module.title, summary: module.subtitle, rows: [])
    }

    private var sectionTitle: String {
        switch mode {
        case .clients where !searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty: return "Results"
        case .teacherVault: return "Courses"
        case .teacherInbox: return "Threads"
        default: return "All"
        }
    }

    private func countLabel(for count: Int) -> String {
        switch mode {
        case .clients:
            if !searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return count == 1 ? "1 match" : "\(count) matches"
            }
            return count == 1 ? "1 client" : "\(count) clients"
        case .teachers: return count == 1 ? "1 teacher" : "\(count) teachers"
        case .classes: return count == 1 ? "1 type" : "\(count) types"
        case .locations: return count == 1 ? "1 location" : "\(count) locations"
        case .marketing: return count == 1 ? "1 item" : "\(count) items"
        case .leaderboards: return count == 1 ? "1 leaderboard" : "\(count) leaderboards"
        case .store: return count == 1 ? "1 product" : "\(count) products"
        case .invoices: return count == 1 ? "1 invoice" : "\(count) invoices"
        case .vault: return count == 1 ? "1 course" : "\(count) courses"
        case .teacherInbox: return count == 1 ? "1 thread" : "\(count) threads"
        case .teacherVault: return count == 1 ? "1 course" : "\(count) courses"
        case .teacherInvoices: return count == 1 ? "1 invoice" : "\(count) invoices"
        }
    }

    private func detailRoute(for row: NativeEntityListRow) -> DetailRoute? {
        switch mode {
        case .clients:
            return .client(row.id, row.title)
        case .teachers:
            return .teacher(row.id, row.title)
        case .classes:
            return .classType(row.id, row.title)
        case .locations:
            return .location(row.id, row.title)
        case .store:
            return .storeProduct(row.id, row.title)
        case .invoices, .teacherInvoices:
            return .invoice(row.id, row.title)
        case .vault:
            return .vaultCourse(row.id, row.title)
        case .marketing:
            if row.id.hasPrefix("campaign-") {
                return .campaign(String(row.id.dropFirst("campaign-".count)), row.title)
            }
            if row.id.hasPrefix("automation-") {
                return .automation(String(row.id.dropFirst("automation-".count)), row.title)
            }
            return nil
        case .leaderboards:
            return .leaderboard(row.id, row.title)
        default:
            return nil
        }
    }
}

private struct NativeClientSearchModifier: ViewModifier {
    let isEnabled: Bool
    @Binding var text: String

    func body(content: Content) -> some View {
        if isEnabled {
#if os(iOS)
            content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: "Name, email or phone")
#else
            content.searchable(text: $text, prompt: "Name, email or phone")
#endif
        } else {
            content
        }
    }
}

private struct ClientEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let clientId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientDetailStore

    init(context: NativeAuthenticatedContext, clientId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.clientId = clientId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientDetailStore(baseURL: context.baseURL, token: context.token, clientId: clientId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct TeacherEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let teacherId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherDetailStore

    init(context: NativeAuthenticatedContext, teacherId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.teacherId = teacherId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherDetailStore(baseURL: context.baseURL, token: context.token, teacherId: teacherId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct ClassTypeEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let classTypeId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClassTypeDetailStore

    init(context: NativeAuthenticatedContext, classTypeId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.classTypeId = classTypeId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClassTypeDetailStore(baseURL: context.baseURL, token: context.token, classTypeId: classTypeId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct LocationEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let locationId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: LocationDetailStore

    init(context: NativeAuthenticatedContext, locationId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.locationId = locationId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: LocationDetailStore(baseURL: context.baseURL, token: context.token, locationId: locationId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct InvoiceEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let invoiceId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: InvoiceDetailStore

    init(context: NativeAuthenticatedContext, invoiceId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.invoiceId = invoiceId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: InvoiceDetailStore(baseURL: context.baseURL, token: context.token, invoiceId: invoiceId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct StoreProductEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let studioProductId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: StoreProductDetailStore

    init(context: NativeAuthenticatedContext, studioProductId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.studioProductId = studioProductId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: StoreProductDetailStore(baseURL: context.baseURL, token: context.token, studioProductId: studioProductId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct VaultCourseEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let courseId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: VaultCourseDetailStore

    init(context: NativeAuthenticatedContext, courseId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.courseId = courseId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: VaultCourseDetailStore(baseURL: context.baseURL, token: context.token, courseId: courseId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct CampaignEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let campaignId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: CampaignDetailStore

    init(context: NativeAuthenticatedContext, campaignId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.campaignId = campaignId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: CampaignDetailStore(baseURL: context.baseURL, token: context.token, campaignId: campaignId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct AutomationEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let automationId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: AutomationDetailStore

    init(context: NativeAuthenticatedContext, automationId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.automationId = automationId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: AutomationDetailStore(baseURL: context.baseURL, token: context.token, automationId: automationId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct LeaderboardEntityDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let leaderboardId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: LeaderboardDetailStore

    init(context: NativeAuthenticatedContext, leaderboardId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.leaderboardId = leaderboardId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: LeaderboardDetailStore(baseURL: context.baseURL, token: context.token, leaderboardId: leaderboardId))
    }

    var body: some View {
        EntityDetailScaffold(snapshot: store.snapshot, isLoading: store.isLoading, errorMessage: store.errorMessage, titleFallback: titleFallback, theme: theme, typography: typography) {
            await store.load()
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct EntityDetailScaffold: View {
    let snapshot: NativeEntityDetailSnapshot?
    let isLoading: Bool
    let errorMessage: String?
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    let retry: @Sendable () async -> Void

    var body: some View {
        NativeLoadableContainer(isLoading: isLoading, errorMessage: errorMessage, theme: theme, typography: typography, retry: retry) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    NativeHeroCard(
                        eyebrow: "Workspace",
                        title: snapshot?.title ?? titleFallback,
                        summary: snapshot?.summary ?? "Loading details…",
                        theme: theme,
                        typography: typography,
                        trailingDetail: nil
                    )

                    if let snapshot {
                        if !snapshot.metrics.isEmpty {
                            NativeSection(title: "Overview", theme: theme) {
                                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                    ForEach(snapshot.metrics) { metric in
                                        NativeMetricPanelCard(metric: metric, theme: theme, typography: typography)
                                    }
                                }
                            }
                        }

                        if !snapshot.items.isEmpty {
                            NativeSection(title: "Details", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(snapshot.items) { item in
                                        NativeProfileItemCard(item: item, theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                }
                            }
                        }

                        if !snapshot.rows.isEmpty {
                            NativeSection(title: snapshot.sectionTitle, theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(snapshot.rows) { row in
                                        NativeEntityListRowCard(row: row, theme: theme, typography: typography)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(snapshot?.title ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }
}

private struct NativeEntityListRowCard: View {
    let row: NativeEntityListRow
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(row.title)
                        .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text(row.subtitle)
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                Spacer()
                if let badge = row.badge {
                    Text(badge)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Color(studioHex: theme.subtleColorHex))
                        .clipShape(Capsule())
                }
            }
            Text(row.detail)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

struct ClientVaultDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let course: NativeLibraryCard
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientVaultDetailStore
    @State private var selectedLesson: ClientVaultLessonSnapshot?

    init(context: NativeAuthenticatedContext, course: NativeLibraryCard, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.course = course
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClientVaultDetailStore(baseURL: context.baseURL, token: context.token, courseId: course.id))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    let snapshot = store.snapshot
                    NativeHeroCard(
                        eyebrow: "Vault course",
                        title: snapshot?.title ?? course.title,
                        summary: snapshot?.summary ?? course.subtitle,
                        theme: theme,
                        typography: typography,
                        trailingDetail: snapshot?.progressSummary ?? course.progressLabel
                    )

                    if let continueLabel = snapshot?.continueLabel, !continueLabel.isEmpty {
                        NativeSection(title: "Continue", theme: theme) {
                            NativeProfileItemCard(
                                item: .init(id: "continue-lesson", label: "Next lesson", value: continueLabel),
                                theme: theme
                            )
                            .environment(\.nativeTypography, typography)
                        }
                    }

                    if let modules = snapshot?.modules, !modules.isEmpty {
                        NativeSection(title: "Modules", theme: theme) {
                            VStack(spacing: 12) {
                                ForEach(modules) { module in
                                    ClientVaultModuleCard(
                                        module: module,
                                        theme: theme,
                                        typography: typography,
                                        onOpenLesson: { selectedLesson = $0 }
                                    )
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
            .navigationDestination(item: $selectedLesson) { lesson in
                ClientVaultLessonDetailScreen(lesson: lesson, theme: theme, typography: typography)
            }
        }
        .navigationTitle(store.snapshot?.title ?? course.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct ClientVaultModuleCard: View {
    let module: ClientVaultModuleSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenLesson: ((ClientVaultLessonSnapshot) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(module.title)
                .font(NativeTypographyResolver.font(for: .cardTitle, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

            Text(module.subtitle)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))

            VStack(spacing: 10) {
                ForEach(module.lessons) { lesson in
                    Button {
                        onOpenLesson?(lesson)
                    } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Circle()
                                .fill(Color(studioHex: lesson.isCompleted ? theme.primaryColorHex : theme.subtleColorHex))
                                .frame(width: 10, height: 10)
                                .padding(.top, 6)

                            VStack(alignment: .leading, spacing: 4) {
                                Text(lesson.title)
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                                Text(lesson.subtitle)
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))

                                if let stateLabel = lesson.stateLabel, !stateLabel.isEmpty {
                                    Text(stateLabel)
                                        .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(Color(studioHex: theme.canvasColorHex))
                        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

private struct ClientVaultLessonDetailScreen: View {
    let lesson: ClientVaultLessonSnapshot
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Lesson",
                    title: lesson.title,
                    summary: lesson.description ?? lesson.subtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: lesson.stateLabel
                )

                NativeSection(title: "Content", theme: theme) {
                    VStack(spacing: 12) {
                        NativeProfileItemCard(item: .init(id: "content-type", label: "Type", value: lesson.contentType.capitalized), theme: theme)
                            .environment(\.nativeTypography, typography)
                        if let videoDuration = lesson.videoDuration {
                            NativeProfileItemCard(item: .init(id: "duration", label: "Duration", value: "\(videoDuration / 60) min"), theme: theme)
                                .environment(\.nativeTypography, typography)
                        }
                        NativeProfileItemCard(item: .init(id: "available", label: "Available", value: contentSummary), theme: theme)
                            .environment(\.nativeTypography, typography)
                    }
                }

                if !lesson.resources.isEmpty {
                    NativeSection(title: "Resources", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(lesson.resources) { resource in
                                if let url = URL(string: resource.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(
                                            item: .init(id: resource.id, label: resource.type.capitalized, value: resource.title),
                                            theme: theme
                                        )
                                        .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
        .navigationTitle(lesson.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }

    private var contentSummary: String {
        var parts: [String] = []
        if lesson.hasVideo { parts.append("Video") }
        if lesson.hasTextContent { parts.append("Text") }
        if lesson.hasPdf { parts.append("PDF") }
        if parts.isEmpty { return "Lesson details available" }
        return parts.joined(separator: " • ")
    }
}

private enum ClientProfileSheet: String, Identifiable {
    case paymentMethods

    var id: String { rawValue }
}

private struct ClientPaymentMethodsSheet: View {
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClientPaymentMethodsStore
    @Environment(\.dismiss) private var dismiss

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.theme = theme
        self.typography = typography
        _store = StateObject(
            wrappedValue: ClientPaymentMethodsStore(
                baseURL: context.baseURL,
                token: context.token
            )
        )
    }

    var body: some View {
        NavigationStack {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Saved cards")
                        .font(NativeTypographyResolver.font(for: .heroTitle, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Text("Saved cards appear automatically in the secure in-app payment step. You always choose and confirm the card before a purchase.")
                        .font(NativeTypographyResolver.font(for: .body, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))

                    if store.isLoading && store.methods.isEmpty {
                        ProgressView("Loading payment methods…")
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.vertical, 32)
                    } else if let errorMessage = store.errorMessage {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(errorMessage)
                                .foregroundStyle(.red)
                            Button("Try again") { Task { await store.load() } }
                        }
                    } else if store.methods.isEmpty {
                        Label("No saved cards yet", systemImage: "creditcard")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .padding(18)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color(studioHex: theme.surfaceColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        Text("Your next supported one-off card purchase saves the card securely for faster checkout.")
                            .font(.caption)
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    } else {
                        ForEach(store.methods) { method in
                            HStack(spacing: 14) {
                                Image(systemName: "creditcard.fill")
                                    .font(.title2)
                                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(cardLabel(method))
                                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                                    Text(expiryLabel(method))
                                        .font(.caption)
                                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                }
                                Spacer()
                                if method.isDefault {
                                    Text("Default")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                                }
                            }
                            .padding(18)
                            .background(Color(studioHex: theme.surfaceColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        }
                    }
                }
                .padding(20)
            }
            .background(Color(studioHex: theme.canvasColorHex))
            .navigationTitle("Payment methods")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .task { if store.methods.isEmpty { await store.load() } }
    }

    private func cardLabel(_ method: MobilePaymentMethod) -> String {
        let brand = (method.brand ?? method.type).replacingOccurrences(of: "_", with: " ").capitalized
        return method.last4.map { "\(brand) •••• \($0)" } ?? brand
    }

    private func expiryLabel(_ method: MobilePaymentMethod) -> String {
        guard let month = method.expiryMonth, let year = method.expiryYear else {
            return "Available at checkout"
        }
        return String(format: "Expires %02d/%02d", month, year % 100)
    }
}

struct LiveProfileScreen: View {
    let role: AppRole
    let user: MobileSessionUser?
    let appMetadata: BrandingFoundation.AppMetadata?
    let appLinks: AppLinks?
    let context: NativeAuthenticatedContext?
    let theme: StudioTheme
    let typography: StudioTypography
    var viewSwitch: NativeViewSwitchState? = nil
    let onSignOut: (() -> Void)?
    @State private var clientSheet: ClientProfileSheet?
    @State private var showingDeleteConfirmation = false
    @State private var isDeletingAccount = false
    @State private var deletionErrorMessage: String?
    @State private var referral: MobileReferralSummary?
    @State private var referralCheckedToken: String?
    @State private var receiptsAvailable = false
    @State private var receiptsCheckedToken: String?
    @Environment(\.nativePushRegistrar) private var pushRegistrar

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                ProfileRootScreen(
                    snapshot: snapshot,
                    theme: theme,
                    typography: typography,
                    onAction: { action in
                        if role == .client,
                           action.title == "Payment methods",
                           context != nil {
                            clientSheet = .paymentMethods
                        }
                    },
                    headerAccessory: viewSwitch.map {
                        AnyView(NativeViewSwitchSection(state: $0, theme: theme, typography: typography))
                    }
                )

                if role == .owner, let ownerDashboardItems {
                    NativeSection(title: "Studio dashboard", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(ownerDashboardItems) { item in
                                if let url = URL(string: item.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(item: .init(id: item.id, label: item.label, value: item.value), theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 20)
                }

#if os(iOS)
                // Owners only, when the server says Accounting is on for them (hidden on any failure).
                if role == .owner, viewSwitch?.isViewingAs != true, receiptsAvailable, let context {
                    AddReceiptProfileEntry(context: context, theme: theme, typography: typography)
                        .environment(\.nativeTypography, typography)
                        .padding(.horizontal, 20)
                }
#endif

                // Shown whenever the studio runs Refer a friend for this member (read only; the screen makes the link).
                if role == .client, let context, let referral, referral.isShowable {
                    ReferFriendProfileEntry(context: context, summary: referral, theme: theme, typography: typography)
                        .environment(\.nativeTypography, typography)
                        .padding(.horizontal, 20)
                }

                if role == .client, let context {
                    ClientPersonalNotesSection(context: context, theme: theme)
                        .id(user?.id)
                        .padding(.horizontal, 20)
                }

                // What this person gets on their phone (hidden while an owner uses Switch view).
                if let pushRegistrar, context != nil, viewSwitch?.isViewingAs != true {
                    NativePushSettingsSection(registrar: pushRegistrar, role: role, theme: theme, typography: typography)
                        .padding(.horizontal, 20)
                }

                if let supportSectionItems, !supportSectionItems.isEmpty {
                    NativeSection(title: "Help & policies", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(supportSectionItems) { item in
                                if let url = URL(string: item.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(item: .init(id: item.id, label: item.label, value: item.value), theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 20)
                }

                if let webSectionItems, !webSectionItems.isEmpty {
                    NativeSection(title: "On the web", theme: theme) {
                        VStack(spacing: 12) {
                            ForEach(webSectionItems) { item in
                                if let url = URL(string: item.url) {
                                    Link(destination: url) {
                                        NativeProfileItemCard(item: .init(id: item.id, label: item.label, value: item.value), theme: theme)
                                            .environment(\.nativeTypography, typography)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 20)
                }

                if role == .client, context != nil, viewSwitch?.isViewingAs != true {
                    NativeSection(title: "Account deletion", theme: theme) {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Permanently remove your sign-in and personal profile. Active renewals will be stopped. Booking, payment, refund, tax, fraud-prevention, and signed waiver records may be retained where legally required.")
                                .font(NativeTypographyResolver.font(for: .caption, typography: typography))
                                .foregroundStyle(Color(studioHex: theme.textMutedHex))

                            Button {
                                showingDeleteConfirmation = true
                            } label: {
                                HStack(spacing: 10) {
                                    if isDeletingAccount {
                                        ProgressView()
                                            .tint(.red)
                                    }
                                    Text(isDeletingAccount ? "Deleting account…" : "Delete account")
                                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                }
                                .foregroundStyle(.red)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 15)
                                .background(Color.red.opacity(0.08))
                                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                                .overlay {
                                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                                        .stroke(Color.red.opacity(0.28), lineWidth: 1)
                                }
                            }
                            .buttonStyle(.plain)
                            .disabled(isDeletingAccount)
                            .accessibilityIdentifier("profile.delete-account")
                        }
                    }
                    .padding(.horizontal, 20)
                }

                if let viewSwitch, viewSwitch.isViewingAs {
                    Button {
                        viewSwitch.switchTo(.owner)
                    } label: {
                        Text("Back to owner view")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(.white)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                            .background(Color(studioHex: theme.primaryColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 28)
                } else if let onSignOut {
                    Button(action: onSignOut) {
                        Text("Sign out")
                            .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                            .foregroundStyle(.white)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                            .background(Color(studioHex: theme.primaryColorHex))
                            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 28)
                }
            }
            .padding(.top, 28)
        }
        .task(id: context?.token) {
            await loadReferral()
            await loadReceiptsAvailability()
        }
        .sheet(item: $clientSheet) { sheet in
            switch sheet {
            case .paymentMethods:
                if let context {
                    ClientPaymentMethodsSheet(
                        context: context,
                        theme: theme,
                        typography: typography
                    )
                }
            }
        }
        .alert("Delete account permanently?", isPresented: $showingDeleteConfirmation) {
            Button("Cancel", role: .cancel) {}
            Button("Delete account", role: .destructive) {
                Task { await deleteAccount() }
            }
        } message: {
            Text("This cannot be undone. Your sign-in and personal profile will be removed immediately, and active renewals will be stopped.")
        }
        .alert(
            "Account deletion could not be completed",
            isPresented: Binding(
                get: { deletionErrorMessage != nil },
                set: { if !$0 { deletionErrorMessage = nil } }
            )
        ) {
            Button("OK", role: .cancel) { deletionErrorMessage = nil }
        } message: {
            Text(deletionErrorMessage ?? "Please try again.")
        }
    }

    /// Members only, read only (never makes a link). Any failure (or a studio that doesn't run it) just
    /// leaves the entry hidden. Checked once per login, not every time the Profile tab appears.
    @MainActor
    private func loadReferral() async {
        guard role == .client, let context else {
            referral = nil
            referralCheckedToken = nil
            return
        }
        guard referralCheckedToken != context.token else { return }
        do {
            referral = try await NativeFeatureClient().fetchReferrals(baseURL: context.baseURL, bearerToken: context.token)
            referralCheckedToken = context.token
        } catch {
            // Left unchecked so a later visit to Profile can try again.
            referral = nil
        }
    }

    /// Owners only, read only. Any failure (or Accounting off) leaves "Add a receipt" hidden. Checked
    /// once per login, not every time the Profile tab appears.
    @MainActor
    private func loadReceiptsAvailability() async {
        guard role == .owner, viewSwitch?.isViewingAs != true, let context else {
            receiptsAvailable = false
            receiptsCheckedToken = nil
            return
        }
        guard receiptsCheckedToken != context.token else { return }
        do {
            receiptsAvailable = try await NativeFeatureClient().fetchAccountancyStatus(baseURL: context.baseURL, bearerToken: context.token).enabled
            receiptsCheckedToken = context.token
        } catch {
            // Left unchecked so a later visit to Profile can try again.
            receiptsAvailable = false
        }
    }

    @MainActor
    private func deleteAccount() async {
        guard let context, !isDeletingAccount else { return }
        isDeletingAccount = true
        defer { isDeletingAccount = false }

        do {
            let result = try await NativeFeatureClient().deleteAccount(
                baseURL: context.baseURL,
                bearerToken: context.token
            )
            guard result.success else {
                throw NativeBootstrapClientError.message("Account deletion was not confirmed. Please try again.")
            }
            onSignOut?()
        } catch {
            deletionErrorMessage =
                (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    private var snapshot: ProfileSnapshot {
        let fullName = [user?.firstName, user?.lastName]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        let displayName = fullName.isEmpty ? "Account" : fullName
        let studioName = user?.studio.name ?? appMetadata?.appDisplayName ?? "Current"
        let support = appMetadata?.supportEmail ?? "admin@thecurrent.app"

        switch role {
        case .owner:
            return ProfileSnapshot(
                title: displayName,
                summary: "Your studio, your way.",
                items: [
                    .init(id: "owner-account", label: "Account", value: user?.email ?? ""),
                    .init(id: "owner-studio", label: "Studio", value: studioName),
                    .init(id: "owner-support", label: "Support", value: support),
                ],
                actions: []
            )
        case .teacher:
            return ProfileSnapshot(
                title: displayName,
                summary: "Your teaching hub.",
                items: [
                    .init(id: "teacher-account", label: "Account", value: user?.email ?? ""),
                    .init(id: "teacher-studio", label: "Studio", value: studioName),
                    .init(id: "teacher-support", label: "Support", value: support),
                ],
                // "Update availability" and "Notifications" were listed here but opened nothing; removed.
                actions: []
            )
        case .client:
            return ProfileSnapshot(
                title: displayName,
                summary: "Your account and membership.",
                items: [
                    .init(id: "client-account", label: "Account", value: user?.email ?? ""),
                    .init(id: "client-studio", label: "Studio", value: studioName),
                    .init(id: "client-credits", label: "Credits", value: user?.credits.map(String.init) ?? "0"),
                ],
                // "Preferences" was listed here but opened nothing; removed.
                actions: [
                    .init(title: "Payment methods", subtitle: "Manage how you pay"),
                ]
            )
        }
    }

    /// Owner tools that live on the web dashboard open there instead of dead buttons in the app.
    private var ownerDashboardItems: [ProfileLinkItem]? {
        guard let baseURL = context?.baseURL else { return nil }
        let root = baseURL.absoluteString.hasSuffix("/") ? String(baseURL.absoluteString.dropLast()) : baseURL.absoluteString
        return [
            .init(id: "web-dashboard", label: "Dashboard", value: "Open on the web", url: "\(root)/studio"),
            .init(id: "web-settings", label: "Settings and branding", value: "Open on the web", url: "\(root)/studio/settings"),
        ]
    }

    private var supportSectionItems: [ProfileLinkItem]? {
        var items: [ProfileLinkItem] = []
        if let supportEmail = appMetadata?.supportEmail, !supportEmail.isEmpty {
            items.append(.init(id: "support-email", label: "Email support", value: supportEmail, url: "mailto:\(supportEmail)"))
        }
        if let supportURL = appMetadata?.supportUrl, !supportURL.isEmpty {
            items.append(.init(id: "support-url", label: "Support centre", value: supportURL, url: supportURL))
        }
        if let privacyURL = appMetadata?.privacyPolicyUrl, !privacyURL.isEmpty {
            items.append(.init(id: "privacy-url", label: "Privacy policy", value: "View policy", url: privacyURL))
        }
        if let termsURL = appMetadata?.termsUrl, !termsURL.isEmpty {
            items.append(.init(id: "terms-url", label: "Terms", value: "View terms", url: termsURL))
        }
        return items.isEmpty ? nil : items
    }

    private var webSectionItems: [ProfileLinkItem]? {
        guard let appLinks else { return nil }
        switch role {
        case .client:
            return [
                .init(id: "web-account", label: "Account", value: "Open your account on web", url: appLinks.accountUrl),
            ]
        case .owner, .teacher:
            return [
                .init(id: "web-booking", label: "Booking flow", value: "Open the public booking flow", url: appLinks.bookingUrl),
                .init(id: "web-account", label: "Client account", value: "Open the account experience", url: appLinks.accountUrl),
            ]
        }
    }
}

private struct ProfileLinkItem: Identifiable {
    let id: String
    let label: String
    let value: String
    let url: String
}

struct TeacherGrowthLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherGrowthStore
    @State private var selectedTrack: NativeLibraryCard?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherGrowthStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeStableLoadableContainer(hasLoadedContent: store.response != nil || store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                if let response = store.response {
                    TeacherGrowthContentScreen(
                        response: response,
                        theme: theme,
                        typography: typography,
                        onOpenTrack: { selectedTrack = $0 }
                    )
                    .navigationDestination(item: $selectedTrack) { track in
                        TeacherGrowthTrackDetailScreen(track: track, response: response, theme: theme, typography: typography)
                    }
                } else if let snapshot = store.snapshot {
                    GrowthAcademyRootScreen(snapshot: snapshot, theme: theme, typography: typography, onOpenTrack: { selectedTrack = $0 })
                }
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

struct TeacherClassFlowsLiveScreen: View {
    let context: NativeAuthenticatedContext
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: TeacherClassFlowsStore
    @State private var selectedFlow: NativeLibraryCard?

    init(context: NativeAuthenticatedContext, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: TeacherClassFlowsStore(baseURL: context.baseURL, token: context.token))
    }

    var body: some View {
        NavigationStack {
            NativeStableLoadableContainer(hasLoadedContent: store.snapshot != nil, isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
                await store.load()
            }) {
                if let snapshot = store.snapshot {
                    ClassFlowsRootScreen(
                        snapshot: snapshot,
                        theme: theme,
                        typography: typography,
                        onOpenFlow: { selectedFlow = $0 }
                    )
                    .navigationDestination(item: $selectedFlow) { flow in
                        TeacherClassFlowDetailLiveScreen(
                            context: context,
                            contentId: flow.id,
                            titleFallback: flow.title,
                            theme: theme,
                            typography: typography
                        )
                    }
                }
            }
        }
        .task { if store.snapshot == nil { await store.load() } }
    }
}

private struct TeacherGrowthContentScreen: View {
    let response: MobileSocialResponse
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenTrack: (NativeLibraryCard) -> Void

    var body: some View {
        let snapshot = NativeLiveMapper.teacherGrowth(from: response)
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                GrowthAcademyRootScreen(snapshot: snapshot, theme: theme, typography: typography, onOpenTrack: onOpenTrack)

                NativeSection(title: "Performance", theme: theme) {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        NativeMetricPanelCard(metric: .init(id: "accounts", title: "Accounts", value: "\(response.stats.totalAccounts)", detail: "Connected profiles", tone: .calm), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "flows", title: "Flows", value: "\(response.stats.activeFlows)", detail: "Active automations", tone: .active), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "clicks", title: "Clicks", value: "\(response.stats.totalTrackingClicks)", detail: "\(response.stats.totalTrackingConversions) conversions", tone: .calm), theme: theme, typography: typography)
                        NativeMetricPanelCard(metric: .init(id: "training", title: "Training", value: "\(response.training.completedModules)/\(max(response.training.totalModules, 1))", detail: "\(response.training.averageWatchedPercent)% watched", tone: .active), theme: theme, typography: typography)
                    }
                }

                if let active = response.homework.active {
                    NativeSection(title: "Active homework", theme: theme) {
                        NativeProfileItemCard(
                            item: .init(
                                id: active.id,
                                label: active.homework.title,
                                value: active.fullTrackingUrl ?? active.trackingCode ?? active.homework.categoryName
                            ),
                            theme: theme
                        )
                        .environment(\.nativeTypography, typography)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
    }
}

private struct TeacherGrowthTrackDetailScreen: View {
    let track: NativeLibraryCard
    let response: MobileSocialResponse
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: track.category,
                    title: track.title,
                    summary: track.subtitle,
                    theme: theme,
                    typography: typography,
                    trailingDetail: track.progressLabel
                )

                NativeSection(title: "Signal", theme: theme) {
                    VStack(spacing: 12) {
                        NativeProfileItemCard(item: .init(id: "unread", label: "Unread conversations", value: "\(response.stats.unreadConversations)"), theme: theme)
                            .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "revenue", label: "Tracked revenue", value: formattedCurrency(response.stats.totalTrackingRevenue)), theme: theme)
                            .environment(\.nativeTypography, typography)
                        NativeProfileItemCard(item: .init(id: "homework", label: "Homework completed", value: "\(response.homework.totals.completed)"), theme: theme)
                            .environment(\.nativeTypography, typography)
                    }
                }

                if let matchingTrend = response.trending.first(where: { $0.id == track.id }) {
                    NativeSection(title: "Trending detail", theme: theme) {
                        VStack(spacing: 12) {
                            NativeProfileItemCard(item: .init(id: "creator", label: "Creator", value: matchingTrend.creatorUsername), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "views", label: "Views", value: "\(matchingTrend.viewCount)"), theme: theme)
                                .environment(\.nativeTypography, typography)
                            NativeProfileItemCard(item: .init(id: "engagement", label: "Engagement", value: "\(Int(matchingTrend.engagementRate.rounded()))%"), theme: theme)
                                .environment(\.nativeTypography, typography)
                            Link(destination: URL(string: matchingTrend.postUrl) ?? URL(string: "https://www.thecurrent.app")!) {
                                Label("Open source post", systemImage: "arrow.up.right.square")
                                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
        }
        .navigationTitle(track.title)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
    }
}

private struct TeacherClassFlowDetailLiveScreen: View {
    let context: NativeAuthenticatedContext
    let contentId: String
    let titleFallback: String
    let theme: StudioTheme
    let typography: StudioTypography
    @StateObject private var store: ClassFlowDetailStore

    init(context: NativeAuthenticatedContext, contentId: String, titleFallback: String, theme: StudioTheme, typography: StudioTypography) {
        self.context = context
        self.contentId = contentId
        self.titleFallback = titleFallback
        self.theme = theme
        self.typography = typography
        _store = StateObject(wrappedValue: ClassFlowDetailStore(baseURL: context.baseURL, token: context.token, contentId: contentId))
    }

    var body: some View {
        NativeLoadableContainer(isLoading: store.isLoading, errorMessage: store.errorMessage, theme: theme, typography: typography, retry: {
            await store.load()
        }) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 20) {
                    if let response = store.response {
                        NativeHeroCard(
                            eyebrow: response.content.category.name,
                            title: response.content.title,
                            summary: response.content.description ?? response.content.type.capitalized,
                            theme: theme,
                            typography: typography,
                            trailingDetail: response.content.difficulty.capitalized
                        )

                        NativeSection(title: "Availability", theme: theme) {
                            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                                NativeMetricPanelCard(metric: .init(id: "video", title: "Video", value: response.content.resourceAvailability.video ? "Yes" : "No", detail: "Playback", tone: response.content.resourceAvailability.video ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "pdf", title: "PDF", value: response.content.resourceAvailability.pdf ? "Yes" : "No", detail: "Reference sheet", tone: response.content.resourceAvailability.pdf ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "article", title: "Article", value: response.content.resourceAvailability.article ? "Yes" : "No", detail: "Written guidance", tone: response.content.resourceAvailability.article ? .active : .calm), theme: theme, typography: typography)
                                NativeMetricPanelCard(metric: .init(id: "progress", title: "Progress", value: "\(response.progress?.progressPercent ?? 0)%", detail: response.progress?.isCompleted == true ? "Completed" : "In progress", tone: response.progress?.isCompleted == true ? .active : .calm), theme: theme, typography: typography)
                            }
                        }

                        // The server sends full signed links, so the video or PDF opens straight in Safari.
                        let resourceLinks: [(id: String, label: String, url: URL)] = [
                            ("video", "Watch video", response.content.videoUrl),
                            ("pdf", "Open PDF", response.content.pdfUrl),
                        ].compactMap { item in
                            guard let raw = item.2, let url = URL(string: raw), url.scheme == "https" || url.scheme == "http" else { return nil }
                            return (item.0, item.1, url)
                        }
                        if !resourceLinks.isEmpty {
                            NativeSection(title: "Open", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(resourceLinks, id: \.id) { link in
                                        Link(destination: link.url) {
                                            NativeProfileItemCard(item: .init(id: link.id, label: link.label, value: "Opens in Safari"), theme: theme)
                                                .environment(\.nativeTypography, typography)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                        }

                        if let articlePreview = response.content.articlePreview, !articlePreview.isEmpty {
                            NativeSection(title: "Preview", theme: theme) {
                                Text(articlePreview)
                                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(16)
                                    .background(Color(studioHex: theme.surfaceColorHex))
                                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                            }
                        }

                        if !response.relatedContent.isEmpty {
                            NativeSection(title: "Related", theme: theme) {
                                VStack(spacing: 12) {
                                    ForEach(response.relatedContent.prefix(6)) { item in
                                        NativeLibraryCardView(
                                            item: .init(
                                                id: item.id,
                                                category: item.difficulty.capitalized,
                                                title: item.title,
                                                subtitle: item.description ?? item.type.capitalized,
                                                progressLabel: classFlowProgressLabel(for: item.progress)
                                            ),
                                            theme: theme
                                        )
                                        .environment(\.nativeTypography, typography)
                                    }
                                }
                            }
                        }
                    } else {
                        NativeHeroCard(
                            eyebrow: "Class Flow",
                            title: titleFallback,
                            summary: "Loading content…",
                            theme: theme,
                            typography: typography,
                            trailingDetail: nil
                        )
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 20)
            }
        }
        .navigationTitle(store.response?.content.title ?? titleFallback)
#if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
#endif
        .task { if store.response == nil { await store.load() } }
    }
}

private func formattedCurrency(_ value: Double) -> String {
    let formatter = NumberFormatter()
    formatter.numberStyle = .currency
    formatter.currencyCode = "GBP"
    formatter.maximumFractionDigits = 0
    return formatter.string(from: NSNumber(value: value)) ?? String(format: "£%.0f", value)
}

private func classFlowProgressLabel(for progress: MobileClassFlowProgress?) -> String? {
    guard let progress else { return nil }
    if progress.isCompleted {
        return "Completed"
    }
    if progress.progressPercent > 0 {
        return "\(progress.progressPercent)% complete"
    }
    return nil
}

private struct NativeLoadableContainer<Content: View>: View {
    let isLoading: Bool
    let errorMessage: String?
    let theme: StudioTheme
    let typography: StudioTypography
    let retry: () async -> Void
    @ViewBuilder let content: Content

    var body: some View {
        ZStack {
            content
            if isLoading {
                ProgressView()
                    .tint(Color(studioHex: theme.primaryColorHex))
                    .controlSize(.large)
            }
        }
        .overlay(alignment: .top) {
            if let errorMessage, !errorMessage.isEmpty {
                HStack(spacing: 12) {
                    Text(errorMessage)
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                    Spacer()
                    Button("Retry") {
                        Task { await retry() }
                    }
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .buttonStyle(.plain)
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                }
                .padding(14)
                .background(Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .shadow(color: Color.black.opacity(0.08), radius: 8, x: 0, y: 2)
                .padding(.horizontal, 20)
                .padding(.top, 12)
            }
        }
    }
}

private struct NativeStableLoadableContainer<Content: View>: View {
    let hasLoadedContent: Bool
    let isLoading: Bool
    let errorMessage: String?
    let theme: StudioTheme
    let typography: StudioTypography
    let retry: () async -> Void
    @ViewBuilder let content: Content

    var body: some View {
        Group {
            if hasLoadedContent {
                NativeLoadableContainer(
                    isLoading: false,
                    errorMessage: errorMessage,
                    theme: theme,
                    typography: typography,
                    retry: retry
                ) {
                    content
                }
            } else if let errorMessage, !errorMessage.isEmpty, !isLoading {
                VStack(spacing: 14) {
                    Image(systemName: "wifi.exclamationmark")
                        .font(.system(size: 30, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))

                    Text("We couldn't load this screen")
                        .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))

                    Text("Check your connection and try again.")
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                        .multilineTextAlignment(.center)

                    Button("Try again") {
                        Task { await retry() }
                    }
                    .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                    .buttonStyle(.borderedProminent)
                    .tint(Color(studioHex: theme.primaryColorHex))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(28)
            } else {
                VStack(spacing: 14) {
                    ProgressView()
                        .tint(Color(studioHex: theme.primaryColorHex))
                        .controlSize(.large)
                    Text("Loading your information…")
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(28)
            }
        }
        .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
    }
}

private struct InboxThreadListScreen: View {
    let snapshot: InboxSnapshot
    let theme: StudioTheme
    let typography: StudioTypography
    let onOpenThread: (NativeConversationPreview) -> Void

    var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 20) {
                NativeHeroCard(
                    eyebrow: "Inbox",
                    title: snapshot.title,
                    summary: snapshot.summary,
                    theme: theme,
                    typography: typography,
                    trailingDetail: nil
                )

                NativeSection(title: "Threads", theme: theme) {
                    VStack(spacing: 12) {
                        ForEach(snapshot.threads) { thread in
                            Button {
                                onOpenThread(thread)
                            } label: {
                                NativeConversationCard(thread: thread, theme: theme)
                                    .environment(\.nativeTypography, typography)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 28)
        }
    }
}

private struct NativeThreadMessageBubble: View {
    let message: NativeThreadMessage
    let theme: StudioTheme
    let typography: StudioTypography
    @Environment(\.memberShortLinks) private var shortLinks

    /// In the new member look, web addresses show as short tappable labels. Everywhere else: as written.
    private var bodyText: Text {
        guard shortLinks else { return Text(message.body) }
        return Text(MemberLinkify.attributed(
            message.body,
            linkColor: message.isOutgoing ? .white : Color(studioHex: theme.textPrimaryHex)
        ))
    }

    var body: some View {
        VStack(alignment: message.isOutgoing ? .trailing : .leading, spacing: 6) {
            Text(message.senderLabel)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            bodyText
                .font(NativeTypographyResolver.font(for: .body, typography: typography))
                .foregroundStyle(message.isOutgoing ? .white : Color(studioHex: theme.textPrimaryHex))
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
                .background(message.isOutgoing ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .stroke(message.isOutgoing ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                )
            Text("\(message.channelLabel) • \(message.timestampLabel)")
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
        }
        .frame(maxWidth: .infinity, alignment: message.isOutgoing ? .trailing : .leading)
    }
}

public struct NativeCalendarPickerPreviewScreen: View {
    public let theme: StudioTheme
    @State private var selection = Date()

    public init(theme: StudioTheme) {
        self.theme = theme
    }

    public var body: some View {
        NativeCalendarPickerContent(
            selection: $selection,
            theme: theme,
            onCancel: {},
            onConfirm: {}
        )
    }
}

private struct NativeCalendarPickerContent: View {
    @Binding var selection: Date
    let theme: StudioTheme
    let onCancel: () -> Void
    let onConfirm: () -> Void

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 18) {
                Text("Jump straight to the date you want.")
                    .font(.subheadline)
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))

                DatePicker(
                    "Class date",
                    selection: $selection,
                    displayedComponents: .date
                )
                .datePickerStyle(.graphical)
                .tint(Color(studioHex: theme.primaryColorHex))
                .labelsHidden()

                Spacer(minLength: 0)
            }
            .padding(20)
            .background(Color(studioHex: theme.canvasColorHex).ignoresSafeArea())
            .navigationTitle("Choose a date")
#if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
#endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Show classes", action: onConfirm)
                }
            }
        }
    }
}

struct NativeDayNavigator: View {
    @Binding var selectedDate: Date
    let theme: StudioTheme
    let typography: StudioTypography
    let onSelectDate: (Date) async -> Void
    @State private var showingCalendar = false
    @State private var calendarSelection = Date()

    private var calendar: Calendar { .current }

    private var visibleDates: [Date] {
        let today = calendar.startOfDay(for: Date())
        let selection = calendar.startOfDay(for: selectedDate)
        let lowerBoundary = min(today, selection)
        let upperBoundary = max(today, selection)
        guard
            let start = calendar.date(byAdding: .day, value: -7, to: lowerBoundary),
            let end = calendar.date(byAdding: .day, value: 56, to: upperBoundary)
        else {
            return [selection]
        }
        let dayCount = calendar.dateComponents([.day], from: start, to: end).day ?? 0
        return (0...max(dayCount, 0)).compactMap {
            calendar.date(byAdding: .day, value: $0, to: start)
        }
    }

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                Button {
                    shift(by: -1)
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .frame(width: 38, height: 38)
                        .background(
                            Circle()
                                .fill(Color(studioHex: theme.surfaceColorHex))
                                .overlay(
                                    Circle()
                                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                )
                        )
                }
                .buttonStyle(.plain)

                Spacer()

                Button {
                    calendarSelection = selectedDate
                    showingCalendar = true
                } label: {
                    VStack(spacing: 3) {
                        HStack(spacing: 7) {
                            Text(monthLabel(for: selectedDate))
                                .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                            Image(systemName: "calendar")
                                .font(.system(size: 15, weight: .semibold))
                        }
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        Text(daySummaryLabel(for: selectedDate))
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(Color(studioHex: theme.textMutedHex))
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Choose a date. Currently \(accessibleDateLabel(for: selectedDate))")

                Spacer()

                Button {
                    shift(by: 1)
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                        .frame(width: 38, height: 38)
                        .background(
                            Circle()
                                .fill(Color(studioHex: theme.surfaceColorHex))
                                .overlay(
                                    Circle()
                                        .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                )
                        )
                }
                .buttonStyle(.plain)
            }

            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: 10) {
                        ForEach(visibleDates, id: \.self) { date in
                            Button {
                                select(date)
                            } label: {
                                VStack(spacing: 3) {
                                    Text(shortWeekdayLabel(for: date))
                                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                                    Text(dayNumberLabel(for: date))
                                        .font(NativeTypographyResolver.font(for: .sectionTitle, typography: typography))
                                    Text(shortMonthLabel(for: date))
                                        .font(.caption2.weight(.medium))
                                        .opacity(isSelected(date) ? 0.82 : 0.58)
                                }
                                .foregroundStyle(isSelected(date) ? Color.white : Color(studioHex: theme.textPrimaryHex))
                                .frame(width: 58, height: 74)
                                .background(
                                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                                        .fill(isSelected(date) ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 18, style: .continuous)
                                                .stroke(isSelected(date) ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                        )
                                )
                            }
                            .buttonStyle(.plain)
                            .id(date)
                        }
                    }
                    .scrollTargetLayout()
                    .padding(.horizontal, 20)
                }
                .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
                .frame(height: 74)
                .scrollTargetBehavior(.viewAligned(limitBehavior: .always))
                .onAppear {
                    scrollToSelected(using: proxy, animated: false)
                }
                .onChange(of: selectedDate) { _, _ in
                    scrollToSelected(using: proxy, animated: true)
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 20)
        .padding(.bottom, 12)
        .sheet(isPresented: $showingCalendar) {
            NativeCalendarPickerContent(
                selection: $calendarSelection,
                theme: theme,
                onCancel: { showingCalendar = false },
                onConfirm: {
                    showingCalendar = false
                    select(calendarSelection)
                }
            )
        }
        .onChange(of: selectedDate) { _, newValue in
            if !showingCalendar {
                calendarSelection = newValue
            }
        }
#if DEBUG
        .onAppear {
            if ProcessInfo.processInfo.environment["CURRENT_SCREENSHOT_CALENDAR"] == "1" {
                calendarSelection = selectedDate
                showingCalendar = true
            }
        }
#endif
    }

    private func shift(by days: Int) {
        guard let next = calendar.date(byAdding: .day, value: days, to: selectedDate) else { return }
        select(next)
    }

    private func select(_ date: Date) {
        selectedDate = date
        Task { await onSelectDate(date) }
    }

    private func isSelected(_ date: Date) -> Bool {
        calendar.isDate(date, inSameDayAs: selectedDate)
    }

    private func monthLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "LLLL yyyy"
        return formatter.string(from: date)
    }

    private func daySummaryLabel(for date: Date) -> String {
        if calendar.isDateInToday(date) {
            return "Today"
        }
        if calendar.isDateInTomorrow(date) {
            return "Tomorrow"
        }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEEE"
        return formatter.string(from: date)
    }

    private func shortWeekdayLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE"
        return formatter.string(from: date)
    }

    private func shortMonthLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM"
        return formatter.string(from: date)
    }

    private func accessibleDateLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateStyle = .full
        return formatter.string(from: date)
    }

    private func scrollToSelected(
        using proxy: ScrollViewProxy,
        animated: Bool
    ) {
        let target = calendar.startOfDay(for: selectedDate)
        DispatchQueue.main.async {
            if animated {
                withAnimation(.easeInOut(duration: 0.22)) {
                    proxy.scrollTo(target, anchor: .center)
                }
            } else {
                proxy.scrollTo(target, anchor: .center)
            }
        }
    }

    private func dayNumberLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "d"
        return formatter.string(from: date)
    }
}

struct NativeQuickRangeSelector: View {
    @Binding var selectedDays: Int
    let theme: StudioTheme
    let typography: StudioTypography
    let options: [Int]
    let onSelect: (Int) async -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(options, id: \.self) { days in
                    Button {
                        selectedDays = days
                        Task { await onSelect(days) }
                    } label: {
                        Text(label(for: days))
                            .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                            .foregroundStyle(selectedDays == days ? Color.white : Color(studioHex: theme.textPrimaryHex))
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(
                                Capsule(style: .continuous)
                                    .fill(selectedDays == days ? Color(studioHex: theme.primaryColorHex) : Color(studioHex: theme.surfaceColorHex))
                                    .overlay(
                                        Capsule(style: .continuous)
                                            .stroke(selectedDays == days ? .clear : Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                                    )
                            )
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 20)
        }
        .contentMargins(.vertical, 0, for: .scrollContent) // side-scrolling rows never take the tab bar's bottom space
        .padding(.top, 20)
        .padding(.bottom, 8)
    }

    private func label(for days: Int) -> String {
        switch days {
        case 1: return "Today"
        case 7: return "7d"
        case 30: return "30d"
        default: return "\(days)d"
        }
    }
}

private struct NativeRecentBookingCard: View {
    let booking: MobileScheduleDetailRecentBooking
    let isUpdating: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    var canChangeBooking = false
    let onStatusChange: (String) async -> Void
    var onCancel: () -> Void = {}
    var onMove: () -> Void = {}

    private var canUpdateAttendance: Bool {
        ["CONFIRMED", "COMPLETED", "NO_SHOW"].contains(booking.status)
    }

    private var statusLabel: String {
        switch booking.status {
        case "COMPLETED": return "Checked in"
        case "NO_SHOW": return "No show"
        case "CONFIRMED": return "Confirmed"
        default: return booking.status.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(booking.client.firstName) \(booking.client.lastName)")
                .font(NativeTypographyResolver.font(for: .bodyStrong, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
            if !booking.client.email.isEmpty {
                Text(booking.client.email)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.textMutedHex))
            }
            if let phone = booking.client.phone?.trimmingCharacters(in: .whitespacesAndNewlines), !phone.isEmpty {
                NativeClientPhoneRow(
                    phone: phone,
                    name: "\(booking.client.firstName) \(booking.client.lastName)",
                    theme: theme,
                    typography: typography
                )
            }

            HStack {
                Text(statusLabel)
                    .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                    .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                Spacer()
                if isUpdating {
                    ProgressView()
                        .tint(Color(studioHex: theme.primaryColorHex))
                        .controlSize(.small)
                        .accessibilityLabel("Updating attendance")
                } else {
                    Text(NativeLiveMapper.relativeTime(booking.createdAt))
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                        .foregroundStyle(Color(studioHex: theme.textMutedHex))
                }
            }

            if canUpdateAttendance {
                HStack(spacing: 8) {
                    if booking.status != "COMPLETED" {
                        NativeAttendanceActionButton(
                            title: "Check in",
                            systemImage: "checkmark.circle.fill",
                            foregroundColor: .white,
                            backgroundColor: .green,
                            isDisabled: isUpdating,
                            action: { await onStatusChange("COMPLETED") }
                        )
                    }
                    if booking.status != "NO_SHOW" {
                        NativeAttendanceActionButton(
                            title: "No show",
                            systemImage: "person.crop.circle.badge.xmark",
                            foregroundColor: .red,
                            backgroundColor: Color.red.opacity(0.1),
                            isDisabled: isUpdating,
                            action: { await onStatusChange("NO_SHOW") }
                        )
                    }
                    if booking.status != "CONFIRMED" {
                        NativeAttendanceActionButton(
                            title: "Reset",
                            systemImage: "arrow.counterclockwise",
                            foregroundColor: Color(studioHex: theme.textPrimaryHex),
                            backgroundColor: Color(studioHex: theme.subtleColorHex),
                            isDisabled: isUpdating,
                            action: { await onStatusChange("CONFIRMED") }
                        )
                    }
                }
            }

            if canChangeBooking && canUpdateAttendance {
                HStack(spacing: 8) {
                    if booking.status == "CONFIRMED" {
                        NativeAttendanceActionButton(
                            title: "Move",
                            systemImage: "arrow.left.arrow.right",
                            foregroundColor: Color(studioHex: theme.primaryColorHex),
                            backgroundColor: Color(studioHex: theme.subtleColorHex),
                            isDisabled: isUpdating,
                            action: { onMove() }
                        )
                    }
                    NativeAttendanceActionButton(
                        title: "Cancel booking",
                        systemImage: "xmark.circle",
                        foregroundColor: .red,
                        backgroundColor: Color.red.opacity(0.1),
                        isDisabled: isUpdating,
                        action: { onCancel() }
                    )
                }
            }
        }
        .padding(18)
        .background(Color(studioHex: theme.surfaceColorHex))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: Color.black.opacity(0.06), radius: 8, x: 0, y: 2)
    }
}

private struct NativeAttendanceActionButton: View {
    let title: String
    let systemImage: String
    let foregroundColor: Color
    let backgroundColor: Color
    let isDisabled: Bool
    let action: () async -> Void

    var body: some View {
        Button {
            Task { await action() }
        } label: {
            Label(title, systemImage: systemImage)
                .font(.caption.weight(.semibold))
                .lineLimit(1)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity)
                .foregroundStyle(foregroundColor)
                .background(backgroundColor)
                .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(isDisabled)
        .opacity(isDisabled ? 0.55 : 1)
    }
}

private struct NativeComposerBar: View {
    let role: AppRole
    let availableChannels: [NativeInboxChannel]
    @Binding var selectedChannel: NativeInboxChannel
    @Binding var subject: String
    @Binding var message: String
    @FocusState.Binding var isComposerFocused: Bool
    let isSending: Bool
    let theme: StudioTheme
    let typography: StudioTypography
    let onSend: () async -> Void

    var body: some View {
        VStack(spacing: 12) {
            if availableChannels.count > 1 {
                Picker("Channel", selection: $selectedChannel) {
                    ForEach(availableChannels) { channel in
                        Text(channel.title).tag(channel)
                    }
                }
                .pickerStyle(.segmented)
            }

            if selectedChannel == .email && role != .client {
                TextField("Subject", text: $subject)
                    .textFieldStyle(.plain)
                    .font(NativeTypographyResolver.font(for: .body, typography: typography))
                    .focused($isComposerFocused)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                    )
            }

            HStack(alignment: .bottom, spacing: 12) {
                TextField(role == .client ? "Message your studio" : "Write a message", text: $message, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(NativeTypographyResolver.font(for: .body, typography: typography))
                    .focused($isComposerFocused)
                    .lineLimit(1 ... 5)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(Color(studioHex: theme.surfaceColorHex))
                    .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 22, style: .continuous)
                            .stroke(Color(studioHex: theme.subtleColorHex), lineWidth: 1)
                    )

                Button {
                    Task { await onSend() }
                } label: {
                    if isSending {
                        ProgressView()
                            .tint(.white)
                            .frame(width: 52, height: 52)
                    } else {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 52, height: 52)
                    }
                }
                .buttonStyle(.plain)
                .background(Color(studioHex: theme.primaryColorHex))
                .clipShape(Circle())
                .disabled(isSending || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(isSending || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.55 : 1)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 14)
        .padding(.bottom, 24)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(Color(studioHex: theme.subtleColorHex))
                .frame(height: 1)
        }
    }
}
#endif

/// A client's phone number with Call and Text buttons that open the phone's own apps.
private struct NativeClientPhoneRow: View {
    let phone: String
    let name: String
    let theme: StudioTheme
    let typography: StudioTypography

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "phone.fill")
                .font(.caption)
                .foregroundStyle(Color(studioHex: theme.textMutedHex))
            Text(phone)
                .font(NativeTypographyResolver.font(for: .detail, typography: typography))
                .foregroundStyle(Color(studioHex: theme.textPrimaryHex))
                .textSelection(.enabled)
            Spacer(minLength: 0)
            if let callURL = NativeClientPhone.callURL(phone) {
                Link(destination: callURL) {
                    Text("Call")
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography).weight(.semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color(studioHex: theme.subtleColorHex), in: Capsule())
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                }
                .accessibilityLabel("Call \(name)")
            }
            if let textURL = NativeClientPhone.textURL(phone) {
                Link(destination: textURL) {
                    Text("Text")
                        .font(NativeTypographyResolver.font(for: .detail, typography: typography).weight(.semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color(studioHex: theme.subtleColorHex), in: Capsule())
                        .foregroundStyle(Color(studioHex: theme.primaryColorHex))
                }
                .accessibilityLabel("Text \(name)")
            }
        }
    }
}

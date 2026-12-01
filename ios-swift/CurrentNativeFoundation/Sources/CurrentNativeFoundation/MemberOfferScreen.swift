import Foundation

// The app's own special offer screen (December 2026), opened by a scanned offer QR code or an offer
// link while the studio's new member look is on. It replaces the offer's web page inside the app.
//
// It is NOT a new way to pay. "Buy" runs the Shop's own purchase (`ClientBookingsStore.purchaseCredits`
// through `MemberCheckoutFlow`), which calls the booking page's own `create-credit-purchase-intent`
// with the offer's link token, then `confirm-credit-purchase`: the same calls the offer's web page
// makes, so the server sets the price, holds the offer, adds the credits and sends the emails.

/// What `GET /api/mobile/offers/{token}` returns.
public struct MobileSpecialOfferResponse: Decodable, Equatable, Sendable {
    public struct Offer: Decodable, Equatable, Sendable {
        public let id: String
        public let token: String
        public let name: String
        public let description: String?
        public let imageUrl: String?
        public let credits: Int
        public let validityDays: Int?
        public let unlimited: Bool
        public let whatYouGet: String
        public let buyInApp: Bool
        public let newClientsOnly: Bool
        public let sentToOnly: Bool
        public let terms: [String]
        public let state: String
        public let stateMessage: String?
    }

    public struct Studio: Decodable, Equatable, Sendable {
        public let name: String
        public let primaryColor: String?
        public let logoUrl: String?
    }

    public struct Price: Decodable, Equatable, Sendable {
        public let amountMinor: Int
        public let amount: Double
        public let currency: String
        public let label: String
    }

    public struct Location: Decodable, Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let address: String?
        public let classTypeId: String?
        public let price: Price
    }

    public struct Viewer: Decodable, Equatable, Sendable {
        public let signedIn: Bool
        public let role: String?
        public let canBuy: Bool
        public let reason: String?
    }

    public let offer: Offer
    public let studio: Studio
    public let locations: [Location]
    public let viewer: Viewer?
    /// False while the studio's new member look is off: the app opens the offer's web page instead.
    public let native: Bool?
    /// BUY, WEB, SIGN_IN, PREVIEW or UNAVAILABLE (src/lib/special-offer-app-logic.ts).
    public let action: String
    public let message: String?
    public let webUrl: String?
}

/// What `POST /api/mobile/promotions/preview` returns for a discount code.
public struct MobilePromotionPreview: Decodable, Equatable, Sendable {
    public let promotionId: String
    public let code: String
    public let name: String?
    public let discountAmountMinor: Int
    public let finalAmountMinor: Int
}

public protocol NativeSpecialOfferClientProtocol: Sendable {
    func fetchOffer(baseURL: URL, studioSubdomain: String, token: String, bearerToken: String?) async throws -> MobileSpecialOfferResponse
    func previewDiscount(baseURL: URL, bearerToken: String, body: MemberDiscountLogic.PreviewBody) async throws -> MobilePromotionPreview
}

public struct NativeSpecialOfferClient: NativeSpecialOfferClientProtocol {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    private struct ErrorPayload: Decodable { let error: String? }
    private struct PreviewPayload: Decodable { let promotion: MobilePromotionPreview }

    public func fetchOffer(baseURL: URL, studioSubdomain: String, token: String, bearerToken: String?) async throws -> MobileSpecialOfferResponse {
        var components = URLComponents(url: baseURL.appending(path: "/api/mobile/offers/\(token)"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "studio", value: studioSubdomain)]
        guard let url = components?.url else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.timeoutInterval = 15
        if let bearerToken { request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await session.data(for: request)
        try Self.validate(response, data: data)
        return try JSONDecoder().decode(MobileSpecialOfferResponse.self, from: data)
    }

    public func previewDiscount(baseURL: URL, bearerToken: String, body: MemberDiscountLogic.PreviewBody) async throws -> MobilePromotionPreview {
        var request = URLRequest(url: baseURL.appending(path: "/api/mobile/promotions/preview"))
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await session.data(for: request)
        try Self.validate(response, data: data)
        return try JSONDecoder().decode(PreviewPayload.self, from: data).promotion
    }

    private static func validate(_ response: URLResponse, data: Data) throws {
        guard let http = response as? HTTPURLResponse else { throw NativeBootstrapClientError.invalidResponse }
        guard (200..<300).contains(http.statusCode) else {
            if let message = (try? JSONDecoder().decode(ErrorPayload.self, from: data))?.error, !message.isEmpty, http.statusCode < 500 {
                throw NativeBootstrapClientError.message(message)
            }
            throw NativeBootstrapClientError.serverError(http.statusCode)
        }
    }
}

/// Plain rules for the offer screen, kept apart so they can be tested.
public enum MemberOfferLogic {
    /// The offer at one location as the Shop's purchase item: a one-off class pack at the offer's price.
    /// The server ignores the price sent here and charges its own price for the offer.
    public static func purchaseItem(offer: MobileSpecialOfferResponse.Offer, location: MobileSpecialOfferResponse.Location) -> NativeBookingOffer? {
        guard let classTypeId = location.classTypeId, !classTypeId.isEmpty else { return nil }
        let packID = "special-offer:\(offer.id)"
        return NativeBookingOffer(
            id: "\(packID):\(location.id)",
            option: MobileBookingOption(
                id: packID,
                bookingType: "pack",
                offerId: packID,
                label: offer.name,
                description: offer.whatYouGet,
                price: location.price.amount,
                currency: location.price.currency,
                credits: offer.credits,
                recurring: false,
                autoRenewAvailable: false,
                isDefault: true,
                customerSavedMethodAvailable: false
            ),
            locationId: location.id,
            locationName: location.name,
            classTypeId: classTypeId,
            classTypeName: offer.name
        )
    }

    /// "€5", or "€5 to €8" when locations charge different prices.
    public static func priceText(_ locations: [MobileSpecialOfferResponse.Location], selected: String?) -> String {
        if let location = locations.first(where: { $0.id == selected }) { return location.price.label }
        let labels = locations.map(\.price.label)
        let unique = labels.reduce(into: [String]()) { list, label in if !list.contains(label) { list.append(label) } }
        if unique.count <= 1 { return unique.first ?? "" }
        let sorted = locations.sorted { $0.price.amount < $1.price.amount }
        return "\(sorted.first!.price.label) to \(sorted.last!.price.label)"
    }

    /// Shown natively only when the website says the new look is on and knows the button.
    public static func showsNatively(_ response: MobileSpecialOfferResponse) -> Bool {
        response.native == true && ["BUY", "WEB", "SIGN_IN", "PREVIEW", "UNAVAILABLE"].contains(response.action)
    }
}

/// A discount code from a scanned QR code, checked in the Shop before paying.
public enum MemberDiscountLogic {
    public struct PreviewBody: Encodable, Equatable, Sendable {
        public let code: String
        public let bookingType: String
        public let locationId: String
        public let classTypeId: String
        public let currency: String
        public let subtotalMinor: Int
        public let checkout: String
    }

    /// Codes work on packs, intro offers and memberships bought in the Shop; never on gifts.
    public static func previewBody(code: String, offer: NativeBookingOffer) -> PreviewBody? {
        let subtotal = minorUnits(offer.option.price, currency: offer.option.currency)
        guard !code.isEmpty, subtotal > 0 else { return nil }
        return PreviewBody(
            code: code,
            bookingType: offer.option.bookingType,
            locationId: offer.locationId,
            classTypeId: offer.classTypeId,
            currency: offer.option.currency,
            subtotalMinor: subtotal,
            checkout: "credits"
        )
    }

    /// Same rule as the website: no minor units for zero-decimal currencies.
    static func minorUnits(_ amount: Double, currency: String) -> Int {
        let zeroDecimal: Set<String> = ["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]
        let factor = zeroDecimal.contains(currency.lowercased()) ? 1.0 : 100.0
        return Int((amount * factor).rounded())
    }

    /// A fresh id each time a code is checked, as the booking page does (8 to 100 letters/digits).
    public static func newAttemptID() -> String {
        "app-code-" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    }

    static func amount(_ minor: Int, currency: String) -> Double {
        let zeroDecimal = minorUnits(1, currency: currency) == 1
        return zeroDecimal ? Double(minor) : Double(minor) / 100
    }
}

#if canImport(SwiftUI)
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// Loads one offer for the screen; signed in or not.
@MainActor
final class MemberOfferScreenModel: ObservableObject {
    enum Phase: Equatable {
        case loading
        case ready(MobileSpecialOfferResponse)
        case fallback
    }

    @Published var phase: Phase = .loading
    let request: NativeOfferOpenRequest
    private let client: NativeSpecialOfferClientProtocol

    init(request: NativeOfferOpenRequest, client: NativeSpecialOfferClientProtocol) {
        self.request = request
        self.client = client
    }

    func load(baseURL: URL, studioSubdomain: String, bearerToken: String?) async {
        do {
            let response = try await client.fetchOffer(baseURL: baseURL, studioSubdomain: studioSubdomain, token: request.token, bearerToken: bearerToken)
            phase = MemberOfferLogic.showsNatively(response) ? .ready(response) : .fallback
        } catch {
            // Can't show it here (a server problem, an older server): the offer's web page instead.
            phase = .fallback
        }
    }
}

/// The offer screen. `context` is the signed-in login (nil when signed out).
struct MemberOfferScreen: View {
    let request: NativeOfferOpenRequest
    let studioSubdomain: String
    let baseURL: URL
    let context: NativeAuthenticatedContext?
    let theme: StudioTheme
    let onSignIn: () -> Void
    let onOpenWeb: (URL) -> Void
    let onPurchased: () -> Void
    let onClose: () -> Void

    @StateObject private var model: MemberOfferScreenModel
    @State private var locationID: String?

    init(
        request: NativeOfferOpenRequest,
        studioSubdomain: String,
        baseURL: URL,
        context: NativeAuthenticatedContext?,
        theme: StudioTheme,
        client: NativeSpecialOfferClientProtocol = NativeSpecialOfferClient(),
        onSignIn: @escaping () -> Void,
        onOpenWeb: @escaping (URL) -> Void,
        onPurchased: @escaping () -> Void,
        onClose: @escaping () -> Void
    ) {
        self.request = request
        self.studioSubdomain = studioSubdomain
        self.baseURL = baseURL
        self.context = context
        self.theme = theme
        self.onSignIn = onSignIn
        self.onOpenWeb = onOpenWeb
        self.onPurchased = onPurchased
        self.onClose = onClose
        _model = StateObject(wrappedValue: MemberOfferScreenModel(request: request, client: client))
    }

    private var palette: MemberPalette { MemberPalette(theme: theme) }

    var body: some View {
        let palette = palette
        ZStack {
            palette.canvas.ignoresSafeArea()
            switch model.phase {
            case .loading:
                ProgressView().tint(palette.deep)
            case .fallback:
                Color.clear.onAppear { onOpenWeb(request.webPage) }
            case .ready(let response):
                if let context, response.action == "BUY" {
                    MemberOfferBuyContent(
                        response: response,
                        palette: palette,
                        theme: theme,
                        context: context,
                        locationID: $locationID,
                        onPurchased: onPurchased,
                        onClose: onClose
                    )
                } else {
                    MemberOfferContent(
                        response: response,
                        palette: palette,
                        locationID: $locationID,
                        footer: { footer(response, palette: palette) },
                        onClose: onClose
                    )
                }
            }
        }
        .task {
            await model.load(baseURL: baseURL, studioSubdomain: studioSubdomain, bearerToken: context?.token)
        }
    }

    @ViewBuilder
    private func footer(_ response: MobileSpecialOfferResponse, palette: MemberPalette) -> some View {
        switch response.action {
        case "SIGN_IN":
            VStack(spacing: 6) {
                MemberPrimaryButton(title: "Sign in to buy", palette: palette) {
                    MemberHaptics.tap()
                    onSignIn()
                }
                Text("New here? You can create an account on the next screen. We'll bring you back to this offer.")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case "WEB":
            VStack(spacing: 6) {
                MemberPrimaryButton(title: "Choose your first class", palette: palette) {
                    MemberHaptics.tap()
                    if let url = NativeIncomingLinkRouter.safeWebURL(response.webUrl, baseURL: baseURL) { onOpenWeb(url) } else { onOpenWeb(request.webPage) }
                }
                if let message = response.message {
                    Text(message)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .multilineTextAlignment(.center)
                }
            }
        case "PREVIEW":
            MemberOfferNote(title: "Staff preview", text: response.message ?? "This is what members see.", palette: palette, tone: .calm)
        default:
            MemberOfferNote(title: "Not available", text: response.message ?? "This offer isn't available.", palette: palette, tone: .warn)
        }
    }
}

/// The offer with a working Buy button (a signed-in member who can use it).
private struct MemberOfferBuyContent: View {
    let response: MobileSpecialOfferResponse
    let palette: MemberPalette
    let theme: StudioTheme
    @Binding var locationID: String?
    let onPurchased: () -> Void
    let onClose: () -> Void

    @StateObject private var store: ClientBookingsStore
    @StateObject private var flow: MemberCheckoutFlow
    @State private var didAct = false

    init(
        response: MobileSpecialOfferResponse,
        palette: MemberPalette,
        theme: StudioTheme,
        context: NativeAuthenticatedContext,
        locationID: Binding<String?>,
        onPurchased: @escaping () -> Void,
        onClose: @escaping () -> Void
    ) {
        self.response = response
        self.palette = palette
        self.theme = theme
        _locationID = locationID
        self.onPurchased = onPurchased
        self.onClose = onClose
        let store = ClientBookingsStore(baseURL: context.baseURL, token: context.token)
        _store = StateObject(wrappedValue: store)
        _flow = StateObject(wrappedValue: MemberCheckoutFlow(store: store, context: context, availableDate: Date()))
    }

    private var location: MobileSpecialOfferResponse.Location? {
        response.locations.first { $0.id == locationID } ?? (response.locations.count == 1 ? response.locations.first : nil)
    }

    var body: some View {
        Group {
            if flow.outcome != nil {
                VStack {
                    MemberDoneView(
                        title: "All set",
                        line1: response.offer.name,
                        line2: "Your classes are ready. Book them from the Book tab.",
                        pill: nil,
                        palette: palette,
                        onDone: onClose
                    )
                }
                .padding(24)
                .frame(maxHeight: .infinity)
                .onAppear(perform: onPurchased)
            } else {
                MemberOfferContent(response: response, palette: palette, locationID: $locationID, footer: { buyFooter }, onClose: onClose)
            }
        }
        .modifier(MemberCheckoutCovers(flow: flow, theme: theme))
        .interactiveDismissDisabled(flow.isWorking)
    }

    private var buyFooter: some View {
        VStack(spacing: 8) {
            MemberSheetError(message: didAct ? store.errorMessage : nil, palette: palette)
            MemberPrimaryButton(
                title: location.map { "Buy for \($0.price.label)" } ?? "Choose where you'll use it",
                palette: palette,
                isWorking: flow.isWorking,
                isDisabled: location == nil
            ) {
                guard let location, let item = MemberOfferLogic.purchaseItem(offer: response.offer, location: location) else { return }
                didAct = true
                MemberHaptics.tap()
                Task {
                    await flow.startCreditPurchase(
                        offer: item,
                        autoRenew: false,
                        savePaymentMethod: false,
                        recurringConsentAccepted: false,
                        extras: MobileCreditPurchaseExtras(specialOfferToken: response.offer.token)
                    )
                }
            }
            Text("One payment. Nothing renews and your card isn't saved.")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(palette.muted)
                .multilineTextAlignment(.center)
        }
    }
}

/// Hero, what you get, price, where, and the plain-words terms. `footer` is the action area.
private struct MemberOfferContent<Footer: View>: View {
    let response: MobileSpecialOfferResponse
    let palette: MemberPalette
    @Binding var locationID: String?
    @ViewBuilder let footer: () -> Footer
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    hero
                    VStack(alignment: .leading, spacing: 0) {
                        if let description = response.offer.description, !description.isEmpty {
                            Text(description)
                                .font(.system(size: 16, weight: .medium))
                                .foregroundStyle(palette.ink)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.top, 20)
                        }
                        priceCard.padding(.top, 18)
                        if response.locations.count > 1 {
                            Text("Where will you use it?")
                                .font(.system(size: 13, weight: .bold))
                                .tracking(0.7)
                                .textCase(.uppercase)
                                .foregroundStyle(palette.muted)
                                .padding(.top, 22)
                            VStack(spacing: 8) {
                                ForEach(response.locations) { location in
                                    MemberChoiceRow(
                                        title: location.name,
                                        subtitle: [location.price.label, location.address].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " · "),
                                        isSelected: location.id == locationID,
                                        palette: palette
                                    ) {
                                        MemberHaptics.select()
                                        locationID = location.id
                                    }
                                }
                            }
                            .padding(.top, 10)
                        }
                        if !response.offer.terms.isEmpty {
                            Text("Good to know")
                                .font(.system(size: 13, weight: .bold))
                                .tracking(0.7)
                                .textCase(.uppercase)
                                .foregroundStyle(palette.muted)
                                .padding(.top, 22)
                            VStack(alignment: .leading, spacing: 10) {
                                ForEach(response.offer.terms, id: \.self) { line in
                                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                                        Circle().fill(palette.deep).frame(width: 6, height: 6).offset(y: -2)
                                        Text(line)
                                            .font(.system(size: 15, weight: .medium))
                                            .foregroundStyle(palette.ink)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                            }
                            .padding(16)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .memberCard(palette, radius: 20)
                            .padding(.top, 10)
                        }
                    }
                    .padding(.horizontal, 20)
                    .padding(.bottom, 24)
                }
            }
            .scrollIndicators(.hidden)
            footer()
                .padding(.horizontal, 20)
                .padding(.top, 12)
                .padding(.bottom, 12)
                .background(palette.canvas)
        }
        .onAppear {
            if locationID == nil, let first = response.locations.first { locationID = first.id }
        }
    }

    private var hero: some View {
        ZStack(alignment: .bottomLeading) {
            palette.brand
            if let imageURL = response.offer.imageUrl.flatMap(URL.init(string:)) {
                AsyncImage(url: imageURL) { image in
                    image.resizable().scaledToFill()
                } placeholder: { Color.clear }
                LinearGradient(colors: [.clear, .black.opacity(0.55)], startPoint: .top, endPoint: .bottom)
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("SPECIAL OFFER")
                        .font(.system(size: 12, weight: .heavy))
                        .tracking(1)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(Capsule().fill(heroText.opacity(0.16)))
                    if response.offer.newClientsOnly {
                        Text("NEW CUSTOMERS")
                            .font(.system(size: 12, weight: .heavy))
                            .tracking(1)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(Capsule().fill(heroText.opacity(0.16)))
                    }
                    Spacer()
                    Button(action: onClose) {
                        Image(systemName: "xmark")
                            .font(.system(size: 15, weight: .bold))
                            .frame(width: 36, height: 36)
                            .background(Circle().fill(heroText.opacity(0.16)))
                    }
                    .accessibilityLabel("Close")
                }
                Spacer(minLength: 24)
                Text(response.studio.name)
                    .font(.system(size: 15, weight: .semibold))
                    .opacity(0.85)
                Text(response.offer.name)
                    .font(.system(size: 32, weight: .heavy))
                    .tracking(-1)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(response.offer.whatYouGet)
                    .font(.system(size: 16, weight: .semibold))
                    .opacity(0.9)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .foregroundStyle(heroText)
            .padding(.horizontal, 20)
            .padding(.top, 18)
            .padding(.bottom, 22)
        }
        .frame(minHeight: 260)
        .clipShape(UnevenRoundedRectangle(bottomLeadingRadius: 32, bottomTrailingRadius: 32, style: .continuous))
    }

    private var heroText: Color {
        response.offer.imageUrl == nil ? palette.onBrand : .white
    }

    private var priceCard: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 3) {
                Text("You pay")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.ink)
                Text(response.offer.credits == 1 ? "1 class" : (response.offer.unlimited ? "One class a day" : "\(response.offer.credits) classes"))
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(palette.muted)
            }
            Spacer()
            Text(MemberOfferLogic.priceText(response.locations, selected: response.locations.count > 1 ? locationID : nil))
                .font(.system(size: 28, weight: .heavy))
                .tracking(-0.8)
                .foregroundStyle(palette.ink)
        }
        .padding(18)
        .memberCard(palette, radius: 22)
    }
}

private struct MemberOfferNote: View {
    enum Tone { case calm, warn }
    let title: String
    let text: String
    let palette: MemberPalette
    let tone: Tone

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(tone == .warn ? palette.warn : palette.deep)
            Text(text)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(palette.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(tone == .warn ? palette.card : palette.soft))
    }
}

#if canImport(UIKit)
/// Shows the offer screen over whatever is on screen (a sheet, the in-app browser, the sign-in
/// screen), like the in-app browser does, so a scan never waits for another screen to close.
@MainActor
enum NativeOfferPresenter {
    private static weak var shown: UIViewController?

    /// False when no screen is in front yet; the caller tries again shortly.
    @discardableResult
    static func present<Content: View>(_ makeContent: (_ dismiss: @escaping () -> Void) -> Content) -> Bool {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        guard let window = scene?.windows.first(where: \.isKeyWindow) ?? scene?.windows.first,
              var top = window.rootViewController else { return false }
        if let shown, shown.presentingViewController != nil {
            // A second scan replaces the offer already open.
            shown.presentingViewController?.dismiss(animated: false)
        }
        while let presented = top.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        var controller: UIViewController?
        let dismiss: () -> Void = { [weak top] in
            if controller?.presentingViewController != nil { top?.dismiss(animated: true) }
            controller = nil
        }
        let host = UIHostingController(rootView: makeContent(dismiss))
        host.modalPresentationStyle = .pageSheet
        host.sheetPresentationController?.prefersGrabberVisible = true
        controller = host
        shown = host
        top.present(host, animated: true)
        return true
    }

    /// Closes the offer screen if it is open (before opening the web page or the sign-in screen).
    static func dismissShown(completion: @escaping () -> Void) {
        guard let shown, let presenter = shown.presentingViewController else { completion(); return }
        presenter.dismiss(animated: true, completion: completion)
    }
}
#endif
#endif

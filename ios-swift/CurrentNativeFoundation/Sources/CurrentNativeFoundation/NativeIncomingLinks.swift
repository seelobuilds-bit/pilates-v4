import Foundation
#if canImport(UIKit)
import UIKit
#endif
#if canImport(SafariServices)
import SafariServices
#endif
#if canImport(Combine)
import Combine
#endif
#if canImport(SwiftUI)
import SwiftUI
#endif

/// A link from outside that opens the app: a scanned QR code for this studio
/// (`https://www.thecurrent.app/{studio}/q/{code}`). The website's
/// `/.well-known/apple-app-site-association` lets each studio app open only its own studio's codes;
/// the bare `/q/{code}` link is never claimed, so the app can always fall back to the website.
/// Any other page of this studio on our site that reaches the app (for example from Safari's
/// "Open in the app" banner on an offer page) is shown as a page inside the app, never dropped.
public enum NativeIncomingLink: Equatable, Hashable, Sendable {
    case qrCode(String)
    /// A special offer link of this studio (`/{studio}/offer/{token}` or `/{studio}/book?offer={token}`).
    /// Shown on the app's own offer screen when the studio's new member look is on, else as `page`.
    case offer(token: String, page: URL)
    case webPage(URL)

    public static let liveHost = "www.thecurrent.app"

    /// Reads a link the phone handed to the app. Accepts the universal link on our own site and, for
    /// simulator testing, the same address behind the app's own URL scheme
    /// (`reformedpilates://www.thecurrent.app/reformed/q/{code}`). Anything else returns nil.
    public static func parse(
        _ url: URL,
        studioSubdomain: String,
        hosts: Set<String>,
        urlScheme: String? = nil
    ) -> NativeIncomingLink? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let scheme = components.scheme?.lowercased()
        let isWebLink = scheme == "https"
        let isAppSchemeLink = urlScheme.map { !$0.isEmpty && scheme == $0.lowercased() } ?? false
        guard isWebLink || isAppSchemeLink else { return nil }
        guard let host = components.host?.lowercased(), hosts.contains(host) else { return nil }

        let segments = components.percentEncodedPath
            .split(separator: "/", omittingEmptySubsequences: true)
            .map { String($0).removingPercentEncoding ?? String($0) }
        let studio = studioSubdomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !studio.isEmpty, segments.first?.lowercased() == studio else { return nil }
        if segments.count == 3, segments[1] == "q" {
            let code = segments[2].lowercased()
            if isQrShortCode(code) { return .qrCode(code) }
        }
        // Another page of this studio: shown inside the app, always as an https page on our site.
        var page = URLComponents()
        page.scheme = "https"
        page.host = host
        page.percentEncodedPath = components.percentEncodedPath
        page.percentEncodedQuery = components.percentEncodedQuery
        guard let pageURL = page.url else { return nil }
        if let token = offerToken(segments: segments, query: components.queryItems) {
            return .offer(token: token, page: pageURL)
        }
        return .webPage(pageURL)
    }

    /// The offer's link token from `/{studio}/offer/{token}` or `/{studio}/book?offer={token}`.
    static func offerToken(segments: [String], query: [URLQueryItem]?) -> String? {
        if segments.count == 3, segments[1] == "offer", isOfferToken(segments[2]) { return segments[2] }
        if segments.count == 2, segments[1] == "book",
           let value = query?.first(where: { $0.name == "offer" })?.value, isOfferToken(value) {
            return value
        }
        return nil
    }

    /// Same rule as the website's link tokens (16 to 64 letters, digits, "-" and "_").
    static func isOfferToken(_ value: String) -> Bool {
        (16...64).contains(value.count) && value.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
    }

    /// Hosts the app accepts links from: the live site plus the host this build talks to.
    public static func hosts(baseURL: URL) -> Set<String> {
        var hosts: Set<String> = [liveHost]
        if let host = baseURL.host?.lowercased(), !host.isEmpty {
            hosts.insert(host)
        }
        return hosts
    }

    /// Eight letters and digits that can't be misread (same rule as the website).
    static func isQrShortCode(_ value: String) -> Bool {
        let allowed = Set("23456789abcdefghjkmnpqrstuvwxyz")
        return value.count == 8 && value.allSatisfy { allowed.contains($0) }
    }

    /// The website page for this code. Opening it counts the scan and remembers it for sign-ups.
    public func webFallbackURL(baseURL: URL) -> URL {
        switch self {
        case .qrCode(let code):
            return baseURL.appending(path: "/q/\(code)")
        case .offer(_, let page):
            return page
        case .webPage(let url):
            return url
        }
    }
}

/// What the website says to show for a scanned QR code (`POST /api/mobile/qr/{code}`).
public struct NativeQrCodeOpenResponse: Decodable, Equatable, Sendable {
    public let open: String
    public let classSessionId: String?
    public let startsAt: String?
    public let locationId: String?
    public let studioSubdomain: String?
    public let webUrl: String?
    /// With `open == "offer"`: the special offer's link token.
    public var offerToken: String? = nil
    /// With `open == "discount"`: the discount code to apply in the Shop.
    public var promotionCode: String? = nil

    public init(open: String, classSessionId: String? = nil, startsAt: String? = nil, locationId: String? = nil, studioSubdomain: String? = nil, webUrl: String? = nil, offerToken: String? = nil, promotionCode: String? = nil) {
        self.open = open
        self.classSessionId = classSessionId
        self.startsAt = startsAt
        self.locationId = locationId
        self.studioSubdomain = studioSubdomain
        self.webUrl = webUrl
        self.offerToken = offerToken
        self.promotionCode = promotionCode
    }

    var startsAtDate: Date? {
        guard let startsAt else { return nil }
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: startsAt) ?? ISO8601DateFormatter().date(from: startsAt)
    }
}

public protocol NativeQrCodeLinkClientProtocol: Sendable {
    func open(baseURL: URL, code: String, studioSubdomain: String, screens: [String]) async throws -> NativeQrCodeOpenResponse
}

public struct NativeQrCodeLinkClient: NativeQrCodeLinkClientProtocol {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    private struct Payload: Encodable {
        let studioSubdomain: String
        let device: String
        let screens: [String]
    }

    public func open(baseURL: URL, code: String, studioSubdomain: String, screens: [String]) async throws -> NativeQrCodeOpenResponse {
        var request = URLRequest(url: baseURL.appending(path: "/api/mobile/qr/\(code)"))
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(Payload(studioSubdomain: studioSubdomain, device: "ios", screens: screens))
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        return try JSONDecoder().decode(NativeQrCodeOpenResponse.self, from: data)
    }
}

/// A special offer to show on the app's offer screen (from a scanned QR code or an offer link).
/// `webPage` is where it falls back to when it can't be shown natively.
public struct NativeOfferOpenRequest: Equatable, Identifiable, Sendable, Codable {
    public var id: String { token }
    public let token: String
    public let webPage: URL

    public init(token: String, webPage: URL) {
        self.token = token
        self.webPage = webPage
    }
}

/// One class to open on the member's Bookings tab, from a scanned QR code.
public struct NativeClassOpenRequest: Equatable, Identifiable, Sendable {
    public let id = UUID()
    public let classSessionId: String
    public let startsAt: Date?
}

/// Holds a scanned QR code from the moment the phone opens the app until it can be shown: the web
/// page straight away when the app can't show it (special offers, discount codes), otherwise the
/// class or timetable once the person has signed in.
@MainActor
public final class NativeIncomingLinkRouter: ObservableObject {
    /// Screens the app can show itself (the website decides the rest). The website offers "offer"
    /// and "discount" only while the studio's new member look is on.
    public static let appScreens = ["class", "schedule", "offer", "discount"]
    /// Owners and instructors see an offer as members see it (read-only); everything else is the web page.
    public static let staffScreens = ["offer"]

    @Published public private(set) var pendingLink: NativeIncomingLink?
    /// Resolved and waiting for a signed-in member.
    @Published public private(set) var waitingToShow: NativeQrCodeOpenResponse?
    /// A web page to open in the browser (consumed by the host view).
    @Published public var webPage: URL?
    /// Bumped when the member's Bookings tab should come to the front.
    @Published public private(set) var bookingsTabRequest = 0
    /// True from a scan's "show the timetable" until a member screen takes it (takeBookingsTab), so
    /// screens that appear a moment later still get it.
    @Published public private(set) var bookingsTabPending = false
    /// One class to open on the Bookings tab (consumed by the Bookings screen).
    @Published public var classRequest: NativeClassOpenRequest?
    /// A special offer to show now, signed in or not (consumed by the host view).
    @Published public var offerRequest: NativeOfferOpenRequest?
    /// A discount code for the member's Shop, kept until the Shop takes it (takeDiscountCode).
    @Published public private(set) var discountCodePending: String?

    private let client: NativeQrCodeLinkClientProtocol
    private let defaults: UserDefaults?

    public init(client: NativeQrCodeLinkClientProtocol = NativeQrCodeLinkClient(), defaults: UserDefaults? = .standard) {
        self.client = client
        self.defaults = defaults
    }

    // MARK: An offer kept through sign-in

    static let heldOfferKey = "CurrentNative.incomingLinks.offerAfterSignIn"
    /// A held offer older than this is dropped (the person moved on).
    static let heldOfferLifetime: TimeInterval = 2 * 60 * 60

    private struct HeldOffer: Codable {
        let request: NativeOfferOpenRequest
        let at: Date
    }

    /// "Sign in to buy" on the offer screen: the offer comes back once someone is signed in, even
    /// if the app is closed in between (for example while confirming a new account's email).
    public func holdOfferForSignIn(_ request: NativeOfferOpenRequest, now: Date = Date()) {
        guard let data = try? JSONEncoder().encode(HeldOffer(request: request, at: now)) else { return }
        defaults?.set(data, forKey: Self.heldOfferKey)
    }

    /// The held offer, once (nil when none, or when it is too old).
    func takeHeldOffer(now: Date = Date()) -> NativeOfferOpenRequest? {
        guard let data = defaults?.data(forKey: Self.heldOfferKey) else { return nil }
        defaults?.removeObject(forKey: Self.heldOfferKey)
        guard let held = try? JSONDecoder().decode(HeldOffer.self, from: data),
              now.timeIntervalSince(held.at) < Self.heldOfferLifetime else { return nil }
        return held.request
    }

    /// Bumped after an offer is bought on the offer screen, so the member screens refresh their credits.
    @Published public private(set) var offerPurchases = 0

    public func offerPurchased() {
        offerPurchases += 1
    }

    /// Called by the member Shop: the scanned discount code, once.
    public func takeDiscountCode() -> String? {
        let code = discountCodePending
        discountCodePending = nil
        return code
    }

    /// The lookup for the latest scan. The router owns it, so nothing in the view can cancel it.
    private var lookup: Task<Void, Never>?
    /// iPhones can hand the same scan to the app more than once (as a link and as an activity, and
    /// again at launch). The repeat within a few seconds is ignored.
    private var lastReceived: (link: NativeIncomingLink, at: Date)?
    static let repeatWindow: TimeInterval = 5

    public func receive(_ link: NativeIncomingLink) {
        pendingLink = link
    }

    /// True when this link was already received a moment ago (the repeat is ignored).
    func isRepeat(_ link: NativeIncomingLink, now: Date = Date()) -> Bool {
        if let lastReceived, lastReceived.link == link, now.timeIntervalSince(lastReceived.at) < Self.repeatWindow {
            return true
        }
        lastReceived = (link, now)
        return false
    }

    /// Keeps the scanned link and asks the website what it opens, in a task of the router's own.
    /// This used to run in a view's `.task(id: pendingLink)`: clearing `pendingLink` restarted that
    /// task and cancelled the lookup before it reached the website, so every scan skipped the
    /// website's answer and fell back to the bare web page, or showed nothing (13 Nov 2026).
    public func receive(_ link: NativeIncomingLink, baseURL: URL, studioSubdomain: String, role: AppRole?) {
        guard !isRepeat(link) else { return }
        if case .webPage(let url) = link {
            webPage = url
            return
        }
        if case .offer(let token, let page) = link {
            offerRequest = NativeOfferOpenRequest(token: token, webPage: page)
            return
        }
        receive(link)
        lookup = Task { [weak self] in
            await self?.resolvePending(baseURL: baseURL, studioSubdomain: studioSubdomain, role: role)
        }
    }

    /// Waits for the lookup started by receive(_:baseURL:studioSubdomain:role:) (tests).
    func waitForLookup() async {
        await lookup?.value
    }

    /// Asks the website what this code opens. No sign-in needed. Staff get the web page.
    public func resolvePending(baseURL: URL, studioSubdomain: String, role: AppRole?) async {
        guard let link = pendingLink else { return }
        pendingLink = nil
        guard case .qrCode(let code) = link else {
            if case .webPage(let url) = link { webPage = url }
            if case .offer(let token, let page) = link { offerRequest = NativeOfferOpenRequest(token: token, webPage: page) }
            return
        }
        let fallback = link.webFallbackURL(baseURL: baseURL)
        let screens = role == nil || role == .client ? Self.appScreens : Self.staffScreens
        do {
            let result = try await client.open(baseURL: baseURL, code: code, studioSubdomain: studioSubdomain, screens: screens)
            if result.open == "offer", let token = result.offerToken, NativeIncomingLink.isOfferToken(token) {
                // Shown straight away, signed in or not: the screen asks for sign-in only to buy.
                offerRequest = NativeOfferOpenRequest(token: token, webPage: Self.safeWebURL(result.webUrl, baseURL: baseURL) ?? fallback)
            } else if result.open == "class" || result.open == "schedule" || (result.open == "discount" && result.promotionCode?.isEmpty == false) {
                waitingToShow = result
            } else {
                webPage = Self.safeWebURL(result.webUrl, baseURL: baseURL) ?? fallback
            }
        } catch {
            webPage = fallback
        }
    }

    /// Called by the signed-in app: members get the class, timetable or Shop, staff the web page.
    /// An offer held through sign-in comes back here too.
    public func showWaiting(role: AppRole, baseURL: URL) {
        if let held = takeHeldOffer() { offerRequest = held }
        guard let result = waitingToShow else { return }
        waitingToShow = nil
        guard role == .client else {
            webPage = Self.safeWebURL(result.webUrl, baseURL: baseURL)
            return
        }
        if result.open == "discount", let code = result.promotionCode, !code.isEmpty {
            discountCodePending = code
            return
        }
        bookingsTabRequest += 1
        bookingsTabPending = true
        if result.open == "class", let classSessionId = result.classSessionId, !classSessionId.isEmpty {
            classRequest = NativeClassOpenRequest(classSessionId: classSessionId, startsAt: result.startsAtDate)
        }
    }

    /// Called by the member screens: true once per scan that should show the timetable.
    public func takeBookingsTab() -> Bool {
        guard bookingsTabPending else { return false }
        bookingsTabPending = false
        return true
    }

    /// Only https pages on the app's own site are opened.
    nonisolated static func safeWebURL(_ value: String?, baseURL: URL) -> URL? {
        guard let value, let url = URL(string: value), url.scheme?.lowercased() == "https" else { return nil }
        guard let host = url.host?.lowercased(), NativeIncomingLink.hosts(baseURL: baseURL).contains(host) else { return nil }
        return url
    }
}

/// Links the phone handed over while the app was starting, before any screen existed to take them
/// (filled by the app delegate, emptied by NativeAppHostView).
@MainActor
public final class NativeIncomingLinkInbox: ObservableObject {
    public static let shared = NativeIncomingLinkInbox()
    @Published public private(set) var urls: [URL] = []

    public func add(_ url: URL) {
        urls.append(url)
    }

    public func drain() -> [URL] {
        let pending = urls
        if !pending.isEmpty { urls = [] }
        return pending
    }
}

#if canImport(UIKit) && canImport(SafariServices)
/// Shows one of our web pages (a special offer, a discount code) in a browser sheet inside the app,
/// over whatever screen is open, so the member never leaves the app.
@MainActor
public enum NativeInAppBrowser {
    /// False when no screen is in front yet; the caller tries again once the app is active.
    @discardableResult
    public static func present(_ url: URL) -> Bool {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        guard let window = scene?.windows.first(where: \.isKeyWindow) ?? scene?.windows.first,
              var top = window.rootViewController else { return false }
        while let presented = top.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        if let open = top as? SFSafariViewController, let below = open.presentingViewController {
            // A second scan replaces the page already open.
            below.dismiss(animated: false)
            top = below
        }
        let safari = SFSafariViewController(url: url)
        safari.dismissButtonStyle = .close
        top.present(safari, animated: true)
        return true
    }
}
#endif

#if canImport(SwiftUI)
private struct NativeIncomingLinkRouterKey: EnvironmentKey {
    static var defaultValue: NativeIncomingLinkRouter? { nil }
}

extension EnvironmentValues {
    /// Set by NativeAppHostView; nil in previews and screenshot mode.
    public var nativeIncomingLinkRouter: NativeIncomingLinkRouter? {
        get { self[NativeIncomingLinkRouterKey.self] }
        set { self[NativeIncomingLinkRouterKey.self] = newValue }
    }
}
#endif

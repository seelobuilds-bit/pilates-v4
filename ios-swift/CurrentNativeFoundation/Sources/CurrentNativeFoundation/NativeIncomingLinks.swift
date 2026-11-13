import Foundation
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
public enum NativeIncomingLink: Equatable, Hashable, Sendable {
    case qrCode(String)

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
        guard segments.count == 3, segments[1] == "q" else { return nil }
        let studio = studioSubdomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !studio.isEmpty, segments[0].lowercased() == studio else { return nil }
        let code = segments[2].lowercased()
        guard isQrShortCode(code) else { return nil }
        return .qrCode(code)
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

    public init(open: String, classSessionId: String? = nil, startsAt: String? = nil, locationId: String? = nil, studioSubdomain: String? = nil, webUrl: String? = nil) {
        self.open = open
        self.classSessionId = classSessionId
        self.startsAt = startsAt
        self.locationId = locationId
        self.studioSubdomain = studioSubdomain
        self.webUrl = webUrl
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
    /// Screens the app can show itself (the website decides the rest).
    public static let appScreens = ["class", "schedule"]

    @Published public private(set) var pendingLink: NativeIncomingLink?
    /// Resolved and waiting for a signed-in member.
    @Published public private(set) var waitingToShow: NativeQrCodeOpenResponse?
    /// A web page to open in the browser (consumed by the host view).
    @Published public var webPage: URL?
    /// Bumped when the member's Bookings tab should come to the front.
    @Published public private(set) var bookingsTabRequest = 0
    /// One class to open on the Bookings tab (consumed by the Bookings screen).
    @Published public var classRequest: NativeClassOpenRequest?

    private let client: NativeQrCodeLinkClientProtocol

    public init(client: NativeQrCodeLinkClientProtocol = NativeQrCodeLinkClient()) {
        self.client = client
    }

    /// The lookup for the latest scan. The router owns it, so nothing in the view can cancel it.
    private var lookup: Task<Void, Never>?

    public func receive(_ link: NativeIncomingLink) {
        pendingLink = link
    }

    /// Keeps the scanned link and asks the website what it opens, in a task of the router's own.
    /// This used to run in a view's `.task(id: pendingLink)`: clearing `pendingLink` restarted that
    /// task and cancelled the lookup before it reached the website, so every scan skipped the
    /// website's answer and fell back to the bare web page, or showed nothing (13 Nov 2026).
    public func receive(_ link: NativeIncomingLink, baseURL: URL, studioSubdomain: String, role: AppRole?) {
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
        guard case .qrCode(let code) = link else { return }
        let fallback = link.webFallbackURL(baseURL: baseURL)
        let screens = role == nil || role == .client ? Self.appScreens : []
        do {
            let result = try await client.open(baseURL: baseURL, code: code, studioSubdomain: studioSubdomain, screens: screens)
            if result.open == "class" || result.open == "schedule" {
                waitingToShow = result
            } else {
                webPage = Self.safeWebURL(result.webUrl, baseURL: baseURL) ?? fallback
            }
        } catch {
            webPage = fallback
        }
    }

    /// Called by the signed-in app: members get the class or timetable, staff the web page.
    public func showWaiting(role: AppRole, baseURL: URL) {
        guard let result = waitingToShow else { return }
        waitingToShow = nil
        guard role == .client else {
            webPage = Self.safeWebURL(result.webUrl, baseURL: baseURL)
            return
        }
        bookingsTabRequest += 1
        if result.open == "class", let classSessionId = result.classSessionId, !classSessionId.isEmpty {
            classRequest = NativeClassOpenRequest(classSessionId: classSessionId, startsAt: result.startsAtDate)
        }
    }

    /// Only https pages on the app's own site are opened.
    nonisolated static func safeWebURL(_ value: String?, baseURL: URL) -> URL? {
        guard let value, let url = URL(string: value), url.scheme?.lowercased() == "https" else { return nil }
        guard let host = url.host?.lowercased(), NativeIncomingLink.hosts(baseURL: baseURL).contains(host) else { return nil }
        return url
    }
}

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

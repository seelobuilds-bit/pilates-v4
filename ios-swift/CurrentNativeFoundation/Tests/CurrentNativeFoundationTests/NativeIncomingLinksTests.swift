import Foundation
import Testing
@testable import CurrentNativeFoundation

// Scanned QR codes open the studio's own app (November 2026). Each app reads only its own studio's
// codes on our site; everything else is left alone so the website keeps working.
@Suite("Incoming QR code links")
struct NativeIncomingLinksTests {
    private let hosts = NativeIncomingLink.hosts(baseURL: URL(string: "https://www.thecurrent.app")!)

    private func parse(_ value: String, studio: String = "reformed", scheme: String? = "reformedpilates") -> NativeIncomingLink? {
        NativeIncomingLink.parse(URL(string: value)!, studioSubdomain: studio, hosts: hosts, urlScheme: scheme)
    }

    @Test func readsThisStudiosQrCodes() {
        #expect(parse("https://www.thecurrent.app/reformed/q/K7Q2MXP4") == .qrCode("k7q2mxp4"))
        #expect(parse("https://www.thecurrent.app/reformed/q/k7q2mxp4/?utm_source=qr") == .qrCode("k7q2mxp4"))
        #expect(parse("reformedpilates://www.thecurrent.app/reformed/q/k7q2mxp4") == .qrCode("k7q2mxp4"))
        #expect(parse("https://www.thecurrent.app/Reformed/q/k7q2mxp4", studio: " reformed ") == .qrCode("k7q2mxp4"))
    }

    @Test func leavesEverythingElseAlone() {
        #expect(parse("https://www.thecurrent.app/riverflow/q/k7q2mxp4") == nil)
        #expect(parse("https://www.thecurrent.app/q/k7q2mxp4") == nil)
        #expect(parse("https://evil.example/reformed/q/k7q2mxp4") == nil)
        #expect(parse("http://www.thecurrent.app/reformed/q/k7q2mxp4") == nil)
        #expect(parse("reformedpilates://stripe-redirect") == nil)
        #expect(parse("otherapp://www.thecurrent.app/reformed/q/k7q2mxp4") == nil)
        #expect(parse("https://www.thecurrent.app/reformed/q/k7q2mxp4", studio: "") == nil)
    }

    @Test func fallsBackToTheShortLink() {
        let base = URL(string: "https://www.thecurrent.app")!
        #expect(NativeIncomingLink.qrCode("k7q2mxp4").webFallbackURL(baseURL: base).absoluteString == "https://www.thecurrent.app/q/k7q2mxp4")
        #expect(NativeIncomingLinkRouter.safeWebURL("https://www.thecurrent.app/q/k7q2mxp4", baseURL: base) != nil)
        #expect(NativeIncomingLinkRouter.safeWebURL("https://evil.example/q/k7q2mxp4", baseURL: base) == nil)
        #expect(NativeIncomingLinkRouter.safeWebURL("javascript:alert(1)", baseURL: base) == nil)
    }

    @Test @MainActor func waitsForSignInThenOpensTheClass() async {
        let router = NativeIncomingLinkRouter(client: StubQrClient(response: NativeQrCodeOpenResponse(
            open: "class",
            classSessionId: "cs_retreat",
            startsAt: "2026-11-21T10:00:00.000Z",
            webUrl: "https://www.thecurrent.app/q/k7q2mxp4"
        )))
        let base = URL(string: "https://www.thecurrent.app")!
        router.receive(.qrCode("k7q2mxp4"))
        await router.resolvePending(baseURL: base, studioSubdomain: "reformed", role: nil)
        #expect(router.pendingLink == nil)
        #expect(router.waitingToShow?.classSessionId == "cs_retreat")
        #expect(router.webPage == nil)

        router.showWaiting(role: .client, baseURL: base)
        #expect(router.waitingToShow == nil)
        #expect(router.bookingsTabRequest == 1)
        // Kept until a member screen takes it, so screens that appear a moment later still get it.
        #expect(router.bookingsTabPending)
        #expect(router.takeBookingsTab())
        #expect(router.takeBookingsTab() == false)
        #expect(router.classRequest?.classSessionId == "cs_retreat")
        #expect(router.classRequest?.startsAt == ISO8601DateFormatter().date(from: "2026-11-21T10:00:00Z"))
    }

    @Test @MainActor func opensTheWebPageForOffersAndForStaff() async {
        let base = URL(string: "https://www.thecurrent.app")!
        let offer = NativeIncomingLinkRouter(client: StubQrClient(response: NativeQrCodeOpenResponse(open: "web", webUrl: "https://www.thecurrent.app/q/k7q2mxp4")))
        offer.receive(.qrCode("k7q2mxp4"))
        await offer.resolvePending(baseURL: base, studioSubdomain: "reformed", role: .client)
        #expect(offer.webPage?.absoluteString == "https://www.thecurrent.app/q/k7q2mxp4")
        #expect(offer.waitingToShow == nil)

        let failing = NativeIncomingLinkRouter(client: StubQrClient(response: nil))
        failing.receive(.qrCode("k7q2mxp4"))
        await failing.resolvePending(baseURL: base, studioSubdomain: "reformed", role: nil)
        #expect(failing.webPage?.absoluteString == "https://www.thecurrent.app/q/k7q2mxp4")

        let owner = NativeIncomingLinkRouter(client: StubQrClient(response: NativeQrCodeOpenResponse(open: "schedule", webUrl: "https://www.thecurrent.app/q/k7q2mxp4")))
        owner.receive(.qrCode("k7q2mxp4"))
        await owner.resolvePending(baseURL: base, studioSubdomain: "reformed", role: nil)
        owner.showWaiting(role: .owner, baseURL: base)
        #expect(owner.webPage?.absoluteString == "https://www.thecurrent.app/q/k7q2mxp4")
        #expect(owner.classRequest == nil)
        #expect(owner.bookingsTabRequest == 0)
    }
}

extension NativeIncomingLinksTests {
    // 1 Dec 2026: on a real iPhone a scan of an offer code opened the app and then nothing. Other
    // pages of the studio that reach the app are now shown inside it instead of being dropped.
    @Test func showsTheStudiosOtherPagesInsideTheApp() {
        // Offer links now open the app's own offer screen (December 2026), keeping the page as the fallback.
        let offer = "https://www.thecurrent.app/reformed/book?offer=hfMePivz7CYTqrWE9zacAUI6&utm_source=qr"
        #expect(parse(offer) == .offer(token: "hfMePivz7CYTqrWE9zacAUI6", page: URL(string: offer)!))
        let booking = "https://www.thecurrent.app/reformed/book?location=loc_1"
        #expect(parse(booking) == .webPage(URL(string: booking)!))
        #expect(parse("https://www.thecurrent.app/reformed/q/k7q2mxp0") == .webPage(URL(string: "https://www.thecurrent.app/reformed/q/k7q2mxp0")!))
        // The app's own scheme becomes the same https page.
        #expect(parse("reformedpilates://www.thecurrent.app/reformed/book?offer=x") == .webPage(URL(string: "https://www.thecurrent.app/reformed/book?offer=x")!))
        #expect(parse("https://www.thecurrent.app/riverflow/book") == nil)
        #expect(parse("https://www.thecurrent.app/") == nil)
        let page = URL(string: offer)!
        #expect(NativeIncomingLink.webPage(page).webFallbackURL(baseURL: URL(string: "https://www.thecurrent.app")!) == page)
    }

    @Test @MainActor func opensAStudioPageStraightAway() {
        let router = NativeIncomingLinkRouter(client: StubQrClient(response: nil))
        let page = URL(string: "https://www.thecurrent.app/reformed/book?offer=x")!
        router.receive(.webPage(page), baseURL: URL(string: "https://www.thecurrent.app")!, studioSubdomain: "reformed", role: .owner)
        #expect(router.webPage == page)
        #expect(router.pendingLink == nil)
    }

    // The same scan can arrive as a link, as a web activity and again at launch: it is looked up once.
    @Test @MainActor func ignoresTheSameScanArrivingTwice() async {
        let client = CountingQrClient()
        let router = NativeIncomingLinkRouter(client: client)
        let base = URL(string: "https://www.thecurrent.app")!
        router.receive(.qrCode("s8q9czku"), baseURL: base, studioSubdomain: "reformed", role: .owner)
        router.receive(.qrCode("s8q9czku"), baseURL: base, studioSubdomain: "reformed", role: .owner)
        await router.waitForLookup()
        #expect(await client.calls == 1)
        #expect(router.webPage?.absoluteString == "https://www.thecurrent.app/reformed/book?offer=x")
        let now = Date()
        #expect(router.isRepeat(.qrCode("k7q2mxp4"), now: now) == false)
        #expect(router.isRepeat(.qrCode("k7q2mxp4"), now: now.addingTimeInterval(1)) == true)
        #expect(router.isRepeat(.qrCode("k7q2mxp4"), now: now.addingTimeInterval(10)) == false)
    }

    // 13 Nov 2026: Tommy's offer QR code opened the app but never the offer. The lookup ran in a
    // view task that cancelled itself when the scan was cleared, so the website was never asked.
    @Test @MainActor func theLookupFinishesAndOpensTheOfferPage() async {
        let base = URL(string: "https://www.thecurrent.app")!
        let offerPage = "https://www.thecurrent.app/reformed/book?offer=hfMePivz7CYTqrWE9zacAUI6"
        let router = NativeIncomingLinkRouter(client: SlowQrClient(response: NativeQrCodeOpenResponse(open: "web", webUrl: offerPage)))
        router.receive(.qrCode("vkfjjfhr"), baseURL: base, studioSubdomain: "reformed", role: .client)
        await router.waitForLookup()
        #expect(router.pendingLink == nil)
        // The website's answer, not the bare fallback page.
        #expect(router.webPage?.absoluteString == offerPage)
        #expect(router.waitingToShow == nil)
    }
}

/// Answers after a short wait and, like URLSession, gives up if its task was cancelled meanwhile.
private struct SlowQrClient: NativeQrCodeLinkClientProtocol {
    let response: NativeQrCodeOpenResponse

    func open(baseURL: URL, code: String, studioSubdomain: String, screens: [String]) async throws -> NativeQrCodeOpenResponse {
        try await Task.sleep(for: .milliseconds(50))
        try Task.checkCancellation()
        return response
    }
}

private actor CountingQrClient: NativeQrCodeLinkClientProtocol {
    private(set) var calls = 0

    func open(baseURL: URL, code: String, studioSubdomain: String, screens: [String]) async throws -> NativeQrCodeOpenResponse {
        calls += 1
        return NativeQrCodeOpenResponse(open: "web", webUrl: "https://www.thecurrent.app/reformed/book?offer=x")
    }
}

private struct StubQrClient: NativeQrCodeLinkClientProtocol {
    let response: NativeQrCodeOpenResponse?

    func open(baseURL: URL, code: String, studioSubdomain: String, screens: [String]) async throws -> NativeQrCodeOpenResponse {
        guard let response else { throw URLError(.notConnectedToInternet) }
        return response
    }
}

import Foundation
import Testing
@testable import CurrentNativeFoundation

// Special offers and discount-code QR codes shown natively (December 2026). The offer screen pays
// only through the booking page's own purchase route with the offer's link token; nothing new charges.
@Suite("Native special offer screen")
struct MemberOfferScreenTests {
    private let hosts = NativeIncomingLink.hosts(baseURL: URL(string: "https://staging.thecurrent.app")!)
    private let base = URL(string: "https://www.thecurrent.app")!

    @Test func readsOfferLinks() {
        let token = "SP7hjIUKy8uEAq4U3UaqG54o"
        let path = URL(string: "https://www.thecurrent.app/reformed/offer/\(token)")!
        #expect(NativeIncomingLink.parse(path, studioSubdomain: "reformed", hosts: hosts) == .offer(token: token, page: path))
        let scheme = URL(string: "reformedpilates://staging.thecurrent.app/reformed/book?offer=\(token)")!
        #expect(NativeIncomingLink.parse(scheme, studioSubdomain: "reformed", hosts: hosts, urlScheme: "reformedpilates")
            == .offer(token: token, page: URL(string: "https://staging.thecurrent.app/reformed/book?offer=\(token)")!))
        // Not a token: stays a web page; another studio's offer is left alone.
        #expect(NativeIncomingLink.parse(URL(string: "https://www.thecurrent.app/reformed/book?offer=short")!, studioSubdomain: "reformed", hosts: hosts)
            == .webPage(URL(string: "https://www.thecurrent.app/reformed/book?offer=short")!))
        #expect(NativeIncomingLink.parse(URL(string: "https://www.thecurrent.app/riverflow/offer/\(token)")!, studioSubdomain: "reformed", hosts: hosts) == nil)
        #expect(NativeIncomingLink.isOfferToken("abc<script>defghijklmnop") == false)
    }

    @Test @MainActor func asksForTheOfferScreenAndShowsItAtOnce() async {
        let client = RecordingQrClient(response: NativeQrCodeOpenResponse(open: "offer", webUrl: "https://www.thecurrent.app/q/qafr2xkm", offerToken: "SP7hjIUKy8uEAq4U3UaqG54o"))
        let router = NativeIncomingLinkRouter(client: client, defaults: nil)
        router.receive(.qrCode("qafr2xkm"))
        await router.resolvePending(baseURL: base, studioSubdomain: "reformed", role: nil)
        #expect(await client.screens == ["class", "schedule", "offer", "discount"])
        #expect(router.offerRequest == NativeOfferOpenRequest(token: "SP7hjIUKy8uEAq4U3UaqG54o", webPage: URL(string: "https://www.thecurrent.app/q/qafr2xkm")!))
        #expect(router.waitingToShow == nil)
        #expect(router.webPage == nil)

        let staff = RecordingQrClient(response: NativeQrCodeOpenResponse(open: "web", webUrl: "https://www.thecurrent.app/q/qafr2xkm"))
        let staffRouter = NativeIncomingLinkRouter(client: staff, defaults: nil)
        staffRouter.receive(.qrCode("qafr2xkm"))
        await staffRouter.resolvePending(baseURL: base, studioSubdomain: "reformed", role: .owner)
        #expect(await staff.screens == ["offer"], "staff see offers read-only, nothing else")
    }

    @Test @MainActor func aDiscountCodeWaitsForSignInThenGoesToTheShop() async {
        let router = NativeIncomingLinkRouter(client: RecordingQrClient(response: NativeQrCodeOpenResponse(open: "discount", webUrl: "https://www.thecurrent.app/q/aamb97vh", promotionCode: "LEAFLET10")), defaults: nil)
        router.receive(.qrCode("aamb97vh"))
        await router.resolvePending(baseURL: base, studioSubdomain: "reformed", role: nil)
        #expect(router.waitingToShow?.promotionCode == "LEAFLET10")
        router.showWaiting(role: .client, baseURL: base)
        #expect(router.takeDiscountCode() == "LEAFLET10")
        #expect(router.takeDiscountCode() == nil)
        #expect(router.bookingsTabPending == false)
    }

    @Test @MainActor func keepsTheOfferThroughSignIn() {
        let defaults = UserDefaults(suiteName: "offer-tests-\(UUID().uuidString)")!
        let router = NativeIncomingLinkRouter(client: RecordingQrClient(response: nil), defaults: defaults)
        let request = NativeOfferOpenRequest(token: "SP7hjIUKy8uEAq4U3UaqG54o", webPage: URL(string: "https://www.thecurrent.app/q/qafr2xkm")!)
        router.holdOfferForSignIn(request)
        // A fresh router (the app was closed meanwhile) still finds it after sign-in.
        let afterRestart = NativeIncomingLinkRouter(client: RecordingQrClient(response: nil), defaults: defaults)
        afterRestart.showWaiting(role: .client, baseURL: base)
        #expect(afterRestart.offerRequest == request)
        #expect(afterRestart.takeHeldOffer() == nil, "shown once")
        router.holdOfferForSignIn(request, now: Date().addingTimeInterval(-3 * 60 * 60))
        #expect(router.takeHeldOffer() == nil, "an old one is dropped")
    }

    @Test func buysTheOfferAsAOneOffPackAtThatLocation() throws {
        let response = try JSONDecoder().decode(MobileSpecialOfferResponse.self, from: Data(Self.offerJSON.utf8))
        #expect(MemberOfferLogic.showsNatively(response))
        let item = try #require(MemberOfferLogic.purchaseItem(offer: response.offer, location: response.locations[1]))
        #expect(item.option.bookingType == "pack")
        #expect(item.option.offerId == "special-offer:offer_1")
        #expect(item.option.recurring == false && item.option.autoRenewAvailable == false)
        #expect(item.option.customerSavedMethodAvailable == false)
        #expect(item.locationId == "loc_2" && item.classTypeId == "ct_2")
        #expect(item.option.price == 8 && item.option.currency == "gbp")
        #expect(MemberOfferLogic.priceText(response.locations, selected: nil) == "€5 to £8")
        #expect(MemberOfferLogic.priceText(response.locations, selected: "loc_2") == "£8")

        var off = response
        off = try JSONDecoder().decode(MobileSpecialOfferResponse.self, from: Data(Self.offerJSON.replacingOccurrences(of: "\"native\": true", with: "\"native\": false").utf8))
        #expect(MemberOfferLogic.showsNatively(off) == false, "new look off: the web page as before")
    }

    @Test func checksACodeAgainstThePurchase() {
        let option = MobileBookingOption(id: "p", bookingType: "pack", offerId: "pack-5", label: "5 classes", description: "", price: 62.5, currency: "eur", credits: 5, recurring: false, autoRenewAvailable: false, isDefault: true)
        let pack = NativeBookingOffer(id: "p", option: option, locationId: "loc", locationName: "Donegal", classTypeId: "ct", classTypeName: "Reformer")
        let body = MemberDiscountLogic.previewBody(code: "LEAFLET10", offer: pack)
        #expect(body?.subtotalMinor == 6250)
        #expect(body?.checkout == "credits")
        #expect(MemberDiscountLogic.previewBody(code: "", offer: pack) == nil)
        #expect(MemberDiscountLogic.amount(5625, currency: "eur") == 56.25)
        let attempt = MemberDiscountLogic.newAttemptID()
        #expect(attempt.range(of: "^[A-Za-z0-9_-]{8,100}$", options: .regularExpression) != nil)
    }

    @Test func sendsTheOfferTokenOnlyWhenBuyingAnOffer() throws {
        let empty = MobileCreditPurchaseExtras()
        #expect(empty.isEmpty)
        #expect(MobileCreditPurchaseExtras(specialOfferToken: "SP7hjIUKy8uEAq4U3UaqG54o").isEmpty == false)
    }

    static let offerJSON = """
    {
      "offer": {
        "id": "offer_1", "token": "SP7hjIUKy8uEAq4U3UaqG54o", "name": "QA test: 3 classes", "description": null,
        "imageUrl": null, "credits": 3, "validityDays": 30, "unlimited": false,
        "whatYouGet": "3 classes to use within 30 days", "buyInApp": true, "newClientsOnly": true, "sentToOnly": false,
        "terms": ["One per person."], "state": "LIVE", "stateMessage": null
      },
      "studio": { "name": "Reformed", "primaryColor": "#111111", "logoUrl": null },
      "locations": [
        { "id": "loc_1", "name": "Donegal", "address": "Main St", "classTypeId": "ct_1", "price": { "amountMinor": 500, "amount": 5, "currency": "eur", "label": "€5" } },
        { "id": "loc_2", "name": "Enniskillen", "address": "", "classTypeId": "ct_2", "price": { "amountMinor": 800, "amount": 8, "currency": "gbp", "label": "£8" } }
      ],
      "viewer": { "signedIn": true, "role": "CLIENT", "canBuy": true, "reason": null },
      "native": true,
      "action": "BUY",
      "message": null,
      "webUrl": "https://www.thecurrent.app/reformed/book?offer=SP7hjIUKy8uEAq4U3UaqG54o"
    }
    """
}

private actor RecordingQrClient: NativeQrCodeLinkClientProtocol {
    let response: NativeQrCodeOpenResponse?
    private(set) var screens: [String] = []

    init(response: NativeQrCodeOpenResponse?) {
        self.response = response
    }

    func open(baseURL: URL, code: String, studioSubdomain: String, screens: [String]) async throws -> NativeQrCodeOpenResponse {
        self.screens = screens
        guard let response else { throw URLError(.notConnectedToInternet) }
        return response
    }
}

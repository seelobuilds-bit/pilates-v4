// Special offers and discount-code QR codes shown natively in the phone apps (December 2026).
// The apps must pay for an offer only through the booking page's own checkout (create-credit-
// purchase-intent with the offer's link token, then confirm-credit-purchase), so the charge, the
// hold on the offer, the credits, emails and reports are the website's. Nothing here charges.
// Run: pnpm test:offers:in-app
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import * as qr from "../../src/lib/qr-code-logic"
import * as logic from "../../src/lib/special-offer-app-logic"
import { SPECIAL_OFFER_PACK_ID_PREFIX, describeSpecialOfferTerms } from "../../src/lib/special-offer-flow"

const root = path.resolve(__dirname, "../..")
const read = (relative: string) => readFileSync(path.join(root, relative), "utf8")

// 1. What a scan opens in the app. Offer and discount screens only for apps that ask for them.
const base = {
  subdomain: "reformed",
  destination: "BOOKING_PAGE" as const,
  stopped: false,
  device: "ios" as const,
  locationId: "loc_donegal",
  event: null,
  offerLinkToken: null as string | null,
  promotionCode: null as string | null,
  iosAppUrl: null,
  androidAppUrl: null,
  shortCode: "s8q9czku",
}
const newApp = { subdomain: "reformed", screens: qr.parseQrAppScreens(["class", "schedule", "offer", "discount"]) }
const oldApp = { subdomain: "reformed", screens: qr.parseQrAppScreens(["class", "schedule"]) }
const open = (overrides: Record<string, unknown>, app = newApp) =>
  qr.resolveQrAppOpen({ ...base, ...overrides } as Parameters<typeof qr.resolveQrAppOpen>[0], app)
const token = "SP7hjIUKy8uEAq4U3UaqG54o"
assert.deepEqual([...qr.parseQrAppScreens("offer,discount,offers")], ["offer", "discount"])
assert.deepEqual(open({ destination: "SPECIAL_OFFER", offerLinkToken: token }), { open: "offer", offerToken: token })
assert.deepEqual(open({ destination: "SPECIAL_OFFER", offerLinkToken: token }, oldApp), { open: "web" }, "older apps keep the web page")
assert.deepEqual(open({ destination: "SPECIAL_OFFER", offerLinkToken: null }), { open: "schedule", locationId: null }, "an ended offer opens the timetable")
assert.deepEqual(open({ promotionCode: "LEAFLET10" }), { open: "discount", promotionCode: "LEAFLET10", locationId: "loc_donegal" })
assert.deepEqual(open({ promotionCode: "LEAFLET10" }, oldApp), { open: "web" })
assert.deepEqual(
  open({ destination: "EVENT", event: { classSessionId: "cs_1", linkCode: null, startsAt: null }, promotionCode: "LEAFLET10" }),
  { open: "web" },
  "an event with a code keeps the web page (classes are booked without codes in the app)"
)
assert.deepEqual(open({ destination: "EVENT", event: null, promotionCode: "LEAFLET10" }), { open: "discount", promotionCode: "LEAFLET10", locationId: null })
assert.deepEqual(open({ destination: "SPECIAL_OFFER", offerLinkToken: token }, { subdomain: "riverflow", screens: newApp.screens }), { open: "web" }, "another studio's code")
assert.deepEqual(open({ destination: "SPECIAL_OFFER", offerLinkToken: token, stopped: true }), { open: "schedule", locationId: null }, "a paused code")
// Staff apps ask only for the offer screen (read-only preview).
assert.deepEqual(open({ promotionCode: "LEAFLET10" }, { subdomain: "reformed", screens: qr.parseQrAppScreens(["offer"]) }), { open: "web" })

// The app route offers these screens only while the studio's new member look is on.
const qrRoute = read("src/app/api/mobile/qr/[code]/route.ts")
assert.match(qrRoute, /isStudioFeatureOn\(code\.studioId, "apps\.memberNewLook"\)/)
assert.match(qrRoute, /screens\.delete\("offer"\)/)
assert.match(qrRoute, /screens\.delete\("discount"\)/)

// 2. Which button the offer screen shows.
const live = { state: "LIVE" as const, stateMessage: null, locationCount: 1, creditsOnly: true, role: "CLIENT" as const, memberReason: null }
assert.deepEqual(logic.appOfferAction(live), { action: "BUY", message: null })
assert.equal(logic.appOfferAction({ ...live, role: null }).action, "SIGN_IN", "signed out: look first, then sign in")
assert.equal(logic.appOfferAction({ ...live, role: "OWNER" }).action, "PREVIEW")
assert.equal(logic.appOfferAction({ ...live, role: "TEACHER" }).message, logic.APP_OFFER_STAFF_PREVIEW)
assert.equal(logic.appOfferAction({ ...live, creditsOnly: false }).action, "WEB", "class-first offers are bought on the booking page")
assert.deepEqual(logic.appOfferAction({ ...live, state: "FULL", stateMessage: "Sorry, this offer has been fully claimed." }), {
  action: "UNAVAILABLE",
  message: "Sorry, this offer has been fully claimed.",
})
assert.equal(logic.appOfferAction({ ...live, state: "ENDED", stateMessage: null }).message, "This offer isn't available.")
assert.equal(logic.appOfferAction({ ...live, state: "ENDED", stateMessage: "This offer ended on 3 December.", role: null }).action, "UNAVAILABLE")
assert.deepEqual(logic.appOfferAction({ ...live, locationCount: 0 }), { action: "UNAVAILABLE", message: logic.APP_OFFER_NOT_ON_SALE })
assert.deepEqual(logic.appOfferAction({ ...live, memberReason: "You've already used this offer." }), {
  action: "UNAVAILABLE",
  message: "You've already used this offer.",
})

assert.equal(logic.specialOfferUseLimitReason(1, 0), null)
assert.equal(logic.specialOfferUseLimitReason(1, 1), "You've already used this offer.")
assert.equal(logic.specialOfferUseLimitReason(0, 1), "You've already used this offer.", "a limit below one is one")
assert.equal(logic.specialOfferUseLimitReason(3, 2), null)
assert.equal(logic.specialOfferUseLimitReason(3, 3), "You've already used this offer 3 times, which is the limit.")

// 3. The words on the screen.
assert.equal(logic.appOfferWhatYouGet({ credits: 4, validityDays: 35, unlimited: false }), describeSpecialOfferTerms({ credits: 4, validityDays: 35, unlimited: false }))
const terms = logic.appOfferTerms({
  studioName: "Reformed",
  credits: 3,
  validityDays: 30,
  unlimited: false,
  creditsOnly: true,
  newClientsOnly: true,
  sentToOnly: false,
  maxRedemptionsPerClient: 1,
  endsAt: new Date("2026-12-24T23:59:00.000Z"),
  timeZone: "Europe/Dublin",
})
assert.deepEqual(terms, [
  "For new customers only: anyone who hasn't booked with Reformed before.",
  "Use your classes within 30 days of buying.",
  "You pay once and book your classes in the app afterwards. Nothing renews.",
  "One per person.",
  "Offer ends on 24 December 2026.",
])
const unlimitedTerms = logic.appOfferTerms({
  studioName: "Reformed", credits: 14, validityDays: 14, unlimited: true, creditsOnly: false, newClientsOnly: false,
  sentToOnly: true, maxRedemptionsPerClient: 2, endsAt: null,
})
assert.deepEqual(unlimitedTerms, [
  "Only for the customers the studio sent it to.",
  "Your days start with your first class. One class a day.",
  "You pay once when you book your first class. Nothing renews.",
  "Each person can use it up to 2 times.",
])
for (const line of [...terms, ...unlimitedTerms]) assert.ok(line.split(/\s+/).length <= 16, `short line: ${line}`)

// 4. The purchase the apps send: the booking page's own offer checkout, a one-off pack.
const fields = logic.appOfferPurchaseFields({ token, offerId: "offer_1", credits: 3, locationId: "loc_1", classTypeId: "ct_1", currency: "eur" })
assert.equal(fields.specialOfferToken, token)
assert.equal(fields.offerId, `${SPECIAL_OFFER_PACK_ID_PREFIX}offer_1`)
assert.equal(fields.bookingType, "pack")
assert.equal(fields.autoRenew, false)
assert.equal(fields.purchaseFor, "self")

// 5. Source checks: no new charging code, and both apps send the token to the booking page's route.
const appRoute = read("src/app/api/mobile/offers/[token]/route.ts")
assert.doesNotMatch(appRoute, /stripe|paymentIntent|createPayment|reserveSpecialOffer/i, "the app's offer route only reads")
assert.match(appRoute, /loadSpecialOfferView/)
assert.match(appRoute, /native = await isStudioFeatureOn\(studio\.id, "apps\.memberNewLook"\)/, "new look off: the app keeps the web page")
assert.match(read("src/app/api/booking/[subdomain]/offers/[token]/route.ts"), /loadSpecialOfferView/, "web and app read the offer the same way")
const previewRoute = read("src/app/api/mobile/promotions/preview/route.ts")
assert.match(previewRoute, /previewPromotionForRequest/)
assert.doesNotMatch(previewRoute, /reservePromotion|stripe/i, "checking a code never holds it")
assert.match(read("src/app/api/booking/[subdomain]/promotions/validate/route.ts"), /previewPromotionForRequest/)

const iosClient = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift")
assert.match(iosClient, /specialOfferToken/)
assert.match(iosClient, /\/api\/booking\/\\\(studioSubdomain\)\/create-credit-purchase-intent/)
const androidApi = read("mobile/src/lib/api.ts")
assert.match(androidApi, /specialOfferToken/)
assert.match(androidApi, /create-credit-purchase-intent/)

console.log("special offers in the apps: all checks passed")

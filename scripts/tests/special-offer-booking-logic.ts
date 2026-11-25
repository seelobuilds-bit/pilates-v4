import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Special offer links through the normal booking page (review round, 26 Sep 2026): the link opens
// /{subdomain}/book?offer={token}, the customer uses the usual steps, and the offer is the only
// thing on sale. These are the browser-safe helpers and the page wiring.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  return originalResolveFilename.call(this, request.startsWith("@/") ? join(root, "src", request.slice(2)) : request, parent, isMain, options)
}
/* eslint-disable @typescript-eslint/no-require-imports */
const flow = require("../../src/lib/special-offer-flow") as typeof import("../../src/lib/special-offer-flow")
const flowConfig = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
/* eslint-enable @typescript-eslint/no-require-imports */

const token = "AbCdEfGhIjKlMnOpQrStUvWx"
const offer = {
  id: "offer_1",
  name: "Welcome back: 4 classes",
  description: "We miss you",
  credits: 4,
  validityDays: 35,
  classTypeIds: ["beginner", "mat"],
  prices: [
    { locationId: "donegal", amountMinor: 6000, currency: "eur" },
    { locationId: "enniskillen", amountMinor: 5000, currency: "gbp" },
  ],
}

// Links: the old /offer/ path, and the booking page it opens.
assert.equal(flow.buildSpecialOfferPath("reformed", token), `/reformed/offer/${token}`)
assert.equal(flow.buildSpecialOfferBookingPath("reformed", token), `/reformed/book?offer=${token}`)
// Anything else in the link comes along; a second offer= can't replace the link's own.
assert.equal(
  flow.buildSpecialOfferBookingPath("reformed", token, { sf_track: "abc123def", utm_source: ["email", "sms"], offer: "other", location: "donegal", empty: undefined }),
  `/reformed/book?offer=${token}&sf_track=abc123def&utm_source=email&utm_source=sms&location=donegal`
)
assert.equal(flow.specialOfferPackId("offer_1"), "special-offer:offer_1")
assert.equal(flow.isSpecialOfferPackId("special-offer:offer_1"), true)
assert.equal(flow.isSpecialOfferPackId("pack-5"), false)

// A studio with intro offers, drop-ins, memberships and a per-location price for its pack.
const studioConfig = flowConfig.parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["intro", "single", "recurring", "pack"],
    buyCreditsOnlyEnabled: true,
    maxAdvanceBookingDays: 21,
    introOffers: [{ id: "intro-1", label: "Intro Offer", packSize: 3, discountPercent: 0, fixedPrice: 65 }],
    packOffers: [{ id: "pack-5", label: "5 pack", packSize: 5, discountPercent: 10, autoRenewEnabled: true }],
    locationOverrides: [{ locationId: "donegal", packOffers: [{ id: "pack-5", label: "5 pack", packSize: 5, discountPercent: 10, autoRenewEnabled: true, fixedPrice: 99 }] }],
  },
})
const offerConfig = flow.buildSpecialOfferBookingConfig(studioConfig, offer, offer.prices)
assert.equal(offerConfig.normal.buyCreditsOnlyEnabled, false, "no 'Buy credits only' on an offer link")
assert.equal(offerConfig.normal.maxAdvanceBookingDays, 21, "the studio's booking window still applies")
for (const [locationId, locationName, price] of [["donegal", "Donegal Town", 60], ["enniskillen", "Enniskillen", 50]] as const) {
  const resolved = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: offerConfig, locationId, locationName })
  assert.deepEqual(resolved.enabledModes, ["pack"], `${locationName} sells only the offer`)
  assert.deepEqual(resolved.packOffers.map((entry) => entry.id), ["special-offer:offer_1"])
  // (The settings parser refills an empty intro list with its default; it stays switched off.)
  for (const mode of ["single", "intro", "recurring"] as const) {
    assert.equal(flowConfig.isBookingTypeAllowed(resolved, mode), false, `${locationName} can't sell ${mode}`)
  }
  assert.equal(resolved.defaultSelection.offerId, "special-offer:offer_1")
  assert.equal(flowConfig.calculateBookingFlowPrice({ basePrice: 25, bookingType: "pack", flow: resolved, offerId: "special-offer:offer_1" }), price)
  assert.equal(resolved.packOffers[0].autoRenewEnabled, false)
  assert.equal(resolved.packOffers[0].expiresAfterDays, 35)
}

// "Unlimited classes for 14 days" is a 14-class pack with its own wording. The booking page re-reads
// the offer through the settings parser, which used to cap the size at 12 and drop the wording, so
// the card said "Buy 12 credits to use later" under a banner saying 14 (Tommy, 11 Nov 2026).
{
  const unlimitedOffer = { ...offer, id: "offer_unlimited", name: "Refer a friend", credits: 14, validityDays: 14, unlimited: true, classTypeIds: [] }
  const unlimitedConfig = flow.buildSpecialOfferBookingConfig(studioConfig, unlimitedOffer, unlimitedOffer.prices)
  const resolved = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: unlimitedConfig, locationId: "donegal", locationName: "Donegal Town" })
  assert.deepEqual(resolved.packOffers.map((entry) => entry.id), ["special-offer:offer_unlimited"])
  assert.equal(resolved.packOffers[0].packSize, 14, "the card shows the offer's real size, not 12")
  assert.equal(resolved.packOffers[0].termsLabel, "Unlimited classes for 14 days from your first class (one class a day)")
  assert.equal(resolved.packOffers[0].termsLabel, flow.describeSpecialOfferTerms(unlimitedOffer), "the card and the banner say the same thing")
  // Re-read through the settings parser, it keeps "the days start with the first class" and no end date.
  assert.equal(resolved.packOffers[0].daysFromFirstClass, 14)
  assert.equal(resolved.packOffers[0].expiresAfterDays, null)
  assert.deepEqual(resolved.packSizes, [14])
  assert.equal(flowConfig.calculateBookingFlowPrice({ basePrice: 25, bookingType: "pack", flow: resolved, offerId: "special-offer:offer_unlimited" }), 60)
  // An ordinary offer keeps no wording of its own, and a studio's own packs are unchanged.
  const plain = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: offerConfig, locationId: "donegal", locationName: "Donegal Town" })
  assert.equal(plain.packOffers[0].termsLabel ?? null, null)
  assert.equal(plain.packOffers[0].packSize, 4)
  const twenty = flowConfig.parseStudioBookingFlowConfig({ normal: { packOffers: [{ id: "pack-20", label: "20 Class Pack", packSize: 20, discountPercent: 0 }, { id: "autumn", label: "Autumn special", packSize: 15, discountPercent: 0 }] } })
  assert.deepEqual(twenty.normal.packOffers.map((entry) => entry.packSize), [15, 20], "a pack's saved size is kept whatever it is called")
  const huge = flowConfig.parseStudioBookingFlowConfig({ normal: { packOffers: [{ id: "bulk", label: "Bulk", packSize: 500, discountPercent: 0 }] } })
  assert.deepEqual(huge.normal.packOffers.map((entry) => entry.packSize), [100], "a pack is never bigger than 100 classes")
}

// The page's studio data: only priced locations, only the offer's classes, no class-level plans,
// and no credit chooser or "add a person".
type Studio = {
  id: string
  locations: Array<{ id: string; name: string }>
  classTypes: Array<{ id: string; name: string; bookingFlowConfig?: unknown }>
  bookingFlowConfig?: typeof studioConfig
  bookingFeatures?: { locationFirst: boolean; chooseCredits: boolean; addPersonLater: boolean }
}
const studio: Studio = {
  id: "studio",
  locations: [{ id: "donegal", name: "Donegal Town" }, { id: "enniskillen", name: "Enniskillen" }, { id: "sligo", name: "Sligo" }],
  classTypes: [
    { id: "beginner", name: "Beginner", bookingFlowConfig: { enabledModes: ["single"] } },
    { id: "mat", name: "Mat" },
    { id: "private", name: "Private" },
  ],
  bookingFlowConfig: studioConfig,
  bookingFeatures: { locationFirst: true, chooseCredits: true, addPersonLater: true },
}
const offerStudio = flow.applySpecialOfferToStudioData(studio, offer)
assert.deepEqual(offerStudio.locations.map((location) => location.id), ["donegal", "enniskillen"])
assert.deepEqual(offerStudio.classTypes.map((classType) => classType.id), ["beginner", "mat"])
assert.ok(offerStudio.classTypes.every((classType) => classType.bookingFlowConfig === undefined), "class-level plans can't bring other options back")
assert.deepEqual(offerStudio.bookingFeatures, { locationFirst: true, chooseCredits: false, addPersonLater: false })
assert.equal(studio.bookingFeatures?.chooseCredits, true, "the loaded data is left as it was")
assert.equal(flow.applySpecialOfferToStudioData(studio, { ...offer, classTypeIds: [] }).classTypes.length, 3, "no classes named means every class")

// Timetable: other locations and other classes drop out. Full classes stay, with no waitlist: the
// page shows them greyed out as "Full" and they can't be picked.
const slot = (id: string, locationId: string, classTypeId: string, isFull = false) => ({
  id,
  isFull,
  canJoinWaitlist: true,
  location: { id: locationId },
  classType: { id: classTypeId, bookingFlowConfig: { enabledModes: ["single"] } },
})
const slots = flow.filterSpecialOfferSlots<ReturnType<typeof slot>>(
  [slot("a", "donegal", "beginner"), slot("b", "sligo", "beginner"), slot("c", "donegal", "private"), slot("d", "enniskillen", "mat", true), slot("e", "enniskillen", "mat")],
  offer
)
assert.deepEqual(slots.map((entry) => entry.id), ["a", "d", "e"])
assert.equal(slots.find((entry) => entry.id === "d")?.isFull, true)
assert.ok(slots.every((entry) => entry.canJoinWaitlist === false && entry.classType.bookingFlowConfig === undefined))
assert.deepEqual(flow.filterSpecialOfferSlots({ error: "nope" }, offer), [])

// Payment request: the offer as a one-place pack, and nothing that can't go with it.
const payment = flow.specialOfferPaymentFields({ token, view: offer, classSessionId: "session_1" })
assert.equal(payment.specialOfferToken, token)
assert.equal(payment.bookingType, "pack")
assert.equal(payment.offerId, "special-offer:offer_1")
assert.equal(payment.packSize, 4)
assert.equal(payment.quantity, 1)
assert.equal(payment.autoRenew, false)
assert.deepEqual(payment.classSessionIds, ["session_1"])
assert.deepEqual(payment.classSessionQuantities, [{ classSessionId: "session_1", quantity: 1 }])
for (const key of ["promotionCode", "promotionAttemptId", "useCredit", "creditGrantId", "addPerson", "guestName", "waitlistClaimId"] as const) {
  assert.equal(payment[key], undefined, `${key} is never sent with an offer`)
}
const pageBody: Record<string, unknown> = { promotionCode: "SAVE10", useCredit: true, addPerson: true, quantity: 3, bookingType: "single" }
const merged = { ...pageBody, ...payment }
assert.equal(JSON.parse(JSON.stringify(merged)).promotionCode, undefined, "the offer's fields win over the page's")
assert.equal(merged.quantity, 1)

// Forgot password comes back to the offer.
assert.equal(
  flow.withSpecialOfferReturnTo("/reformed/forgot-password", "reformed", token),
  `/reformed/forgot-password?returnTo=${encodeURIComponent(`/reformed/offer/${token}`)}`
)
assert.equal(
  flow.withSpecialOfferReturnTo("/reformed/reset-password?token=x", "reformed", token),
  `/reformed/reset-password?token=x&returnTo=${encodeURIComponent(`/reformed/offer/${token}`)}`
)

// Banner wording.
const bannerLocations = [
  { id: "donegal", name: "Donegal Town", price: { label: "€60.00" } },
  { id: "enniskillen", name: "Enniskillen", price: { label: "£50.00" } },
]
assert.equal(flow.specialOfferPriceSummary(bannerLocations), "€60.00 at Donegal Town or £50.00 at Enniskillen")
assert.equal(flow.specialOfferPriceSummary(bannerLocations, "enniskillen"), "£50.00")
assert.equal(flow.specialOfferPriceSummary([bannerLocations[0], { ...bannerLocations[1], price: { label: "€60.00" } }]), "€60.00")
assert.equal(flow.describeSpecialOfferTerms(offer), "4 classes to use within 35 days")
assert.equal(flow.describeSpecialOfferTerms({ credits: 1, validityDays: null }), "1 class")

// The helpers stay browser-safe; the server library re-exports them.
const flowSource = read("src/lib/special-offer-flow.ts")
assert.doesNotMatch(flowSource, /from "\.\/db"|node:crypto|from "@prisma\/client"/)
assert.match(read("src/lib/special-offers.ts"), /from "\.\/special-offer-flow"/)

// The old link redirects into the booking page with its other parameters, and the public API
// names the offer's id.
const offerPage = read("src/app/(booking)/[subdomain]/offer/[token]/page.tsx")
assert.match(offerPage, /redirect\(buildSpecialOfferBookingPath\(subdomain, token, await searchParams\)\)/)
// The token stays private: the server sends no-referrer and noindex for both addresses (the redirect
// page never renders, so page metadata can't do it), and Clarity isn't loaded on offer pages.
const nextConfig = read("next.config.ts")
assert.match(nextConfig, /\{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" \}/, "origin only, never the token; payment widgets still see the origin")
assert.match(nextConfig, /\{ key: "X-Robots-Tag", value: "noindex, nofollow" \}/)
assert.match(nextConfig, /source: "\/:subdomain\/offer\/:token", headers: offerPageHeaders/)
assert.match(nextConfig, /source: "\/:subdomain\/book", has: \[\{ type: "query", key: "offer" \}\], headers: offerPageHeaders/)
// Clarity is skipped on offer pages and on password pages whose returnTo leads to an offer (the
// full list of private pages is tested in clarity-privacy-logic.ts).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const clarityPrivacy = require("../../src/lib/clarity-privacy") as typeof import("../../src/lib/clarity-privacy")
assert.equal(clarityPrivacy.shouldSkipClarity("/reformed/book", `?offer=${token}`), true)
assert.equal(clarityPrivacy.shouldSkipClarity("/reformed/forgot-password", `?email=a%40b.c&returnTo=%2Freformed%2Foffer%2F${token}`), true)
assert.equal(clarityPrivacy.shouldSkipClarity("/reformed/book", "?coffer=1"), false)
assert.match(read("src/app/layout.tsx"), /\{clarityLoaderScript\("w4af4j7le3"\)\}/)
// Going back to an offer from the password pages is a full page load, so Clarity isn't running.
const forgotPage = read("src/app/(booking)/[subdomain]/forgot-password/page.tsx")
assert.doesNotMatch(forgotPage, /<Link[\s\S]{0,40}href=\{returnTo/)
const resetPage = read("src/app/(booking)/[subdomain]/reset-password/page.tsx")
assert.doesNotMatch(resetPage, /<Link[\s\S]{0,40}href=\{returnTo/)
assert.match(resetPage, /if \(target\.includes\("\/offer\/"\)\) window\.location\.assign\(target\)/)
// Forgot and reset password only link back to a gift or offer on this studio, as the server does.
for (const passwordPage of ["src/app/(booking)/[subdomain]/forgot-password/page.tsx", "src/app/(booking)/[subdomain]/reset-password/page.tsx"]) {
  assert.match(read(passwordPage), /normalizeClientAuthReturnTo\((search|searchParams)\.get\("returnTo"\), subdomain\) \|\| ""/, passwordPage)
}
assert.match(read("src/app/api/booking/[subdomain]/offers/[token]/route.ts"), /offer: \{\s*id: offer\.id,/)

// Booking page wiring.
const page = read("src/app/(booking)/[subdomain]/book/page.tsx")
assert.match(page, /const offerTokenFromUrl = searchParams\.get\("offer"\)/)
// A class or waitlist claim in the link would bring the class's own plans back: ignored on offers.
assert.match(page, /const classSessionIdFromUrl = offerTokenFromUrl \? null : searchParams\.get\("classSessionId"\)/)
assert.match(page, /const waitlistClaimIdFromUrl = offerTokenFromUrl \? null : searchParams\.get\("claim"\)/)
assert.ok(page.indexOf("const offerTokenFromUrl =") < page.indexOf("const classSessionIdFromUrl ="))
// A checkout the page throws away is closed (Back, a new selection), and switching account starts
// the payment over so account B can never pay account A's checkout.
assert.match(page, /if \(step === "checkout" && !paymentFormBusy\) abandonOpenProviderCheckout\(\)/)
// Never closed while a payment is going through (3D Secure, a PayPal or wallet window): every
// caller goes through the same guard, and "Change" account is off while paying.
assert.match(page, /if \(!open \|\| paymentFormBusyRef\.current\) return/)
assert.match(page, /onClick=\{handleLogout\}\s*disabled=\{paymentFormBusy\}/)
assert.match(page, /if \(step !== "checkout"\) return\s*abandonOpenProviderCheckout\(\)\s*paymentIntentRequestVersionRef\.current \+= 1/)
assert.match(
  page,
  /const checkoutClientIdRef = useRef<string \| null>\(null\)\s*useEffect\(\(\) => \{[\s\S]{0,260}if \(!previous \|\| previous === current\) return\s*abandonOpenProviderCheckout\(\)\s*reopenCheckoutOptions\(\)[\s\S]{0,200}setAppliedPromotion\(null\)[\s\S]{0,160}\}, \[client\?\.id\]\)/
)
assert.match(page, /hideAutoRenew=\{specialOffer\.active\}/)
assert.match(page, /const promotionCodeFromUrl = offerTokenFromUrl \? "" :/, "a ?promo code never applies on an offer link")
assert.match(page, /const studioData = useSpecialOfferStudioData\(loadedStudioData, specialOffer\)/)
assert.match(page, /if \(initialLocationId === locationFromUrl && !offerTokenFromUrl\) rememberBookingLocation/)
assert.match(page, /if \(!offerTokenFromUrl\) rememberBookingLocation\(subdomain, location\.id\)/)
assert.equal((page.match(/filterSpecialOfferSlots<TimeSlot>\(data, specialOfferView\)/g) || []).length, 2, "guided and timetable views")
assert.match(page, /if \(specialOffer\.active\) \{\s*if \(!slot\.isFull\) selectScheduleSlotAndContinue\(slot\)\s*return\s*\}/, "one class at a time, never a full one")
assert.match(page, /function selectSlotAndContinue\(slot: TimeSlot\) \{\s*if \(specialOffer\.active && slot\.isFull\) return/)
assert.match(page, /disabled=\{\(specialOffer\.active && slot\.isFull\) \|\|/)
assert.match(page, /fullLabel: specialOffer\.active \? "Full" : "Waitlist"/)
assert.match(page, /fullSlotsUnavailable=\{specialOffer\.active\}/)
const steps = read("src/components/booking/booking-selection-steps.tsx")
assert.match(steps, /disabled=\{fullSlotsUnavailable && slot\.isFull\}/)
assert.match(steps, /\{slot\.isFull && !fullSlotsUnavailable \? \(/, "no 'Join waitlist' on an offer")
assert.match(page, /specialOfferPaymentFields\(\{ token: offerTokenFromUrl, view: specialOfferView, classSessionId: selectedSlot!\.id \}\)/)
assert.match(page, /promotion=\{specialOffer\.active \|\| /, "no code box")
assert.match(page, /hideQuantitySelector=\{isMultiClassCheckout \|\| extraPlaceMode \|\| specialOffer\.active\}/)
assert.match(page, /withSpecialOfferReturnTo\(`\/\$\{subdomain\}\/forgot-password`, subdomain, offerTokenFromUrl\)/)
assert.match(page, /withSpecialOfferReturnTo\(data\.redirectTo, subdomain, offerTokenFromUrl\)/)
assert.match(page, /\{specialOfferNotice \? specialOfferNotice : checkoutWaiver \? \(/, "a customer who can't use the offer never reaches payment")
assert.match(page, /if \(specialOffer\.unavailableMessage\) \{/)
// The embed page is left alone.
assert.doesNotMatch(read("src/app/(booking)/[subdomain]/embed/page.tsx"), /special-offer/)

const component = read("src/components/booking/special-offer-booking.tsx")
assert.match(component, /if \(!paymentsEnabled \|\| !specialOffer\.viewerChecked\) return true/, "no free Confirm path and no payment before the account is checked")
assert.match(component, /Use a different account/)
assert.match(component, /meta\.content = "strict-origin-when-cross-origin"/)
// A failed re-check after sign-in offers "Try again" instead of replacing the page.
assert.match(component, /if \(loadedRef\.current && !offerGone\) setRecheckFailed\(true\)/)
assert.match(component, /We couldn&apos;t check the offer for your account\. Please try again\./)
assert.match(component, /viewerChecked: Boolean\(data\) && checkedFor === viewerKey && !recheckFailed/)

// Checkout wording: no auto-renew row on an offer (or on a paid-once membership, PR #301), and a
// space before "Book as normal".
const panel = read("src/components/booking/booking-checkout-panel.tsx")
assert.match(panel, /\{hideAutoRenew( \|\| paidOnce)? \? null : \(/)
assert.match(panel, /: ""\}\s*\{" "\}Book as normal after this/)

// Server: a new offer checkout first closes the customer's own unfinished ones for that offer, and an
// abandoned checkout gives its offer hold back straight away.
const offerLib = read("src/lib/special-offers.ts")
assert.ok(
  offerLib.indexOf("await releaseClientOpenCheckoutsForSpecialOffer({ offer: checkout.offer, clientId: input.clientId, reservationKey })") <
    offerLib.indexOf("return reserveSpecialOfferForCheckout({\n    offerId: checkout.offer.id,")
)
assert.match(offerLib, /if \(intentStatus !== "canceled"\) return/, "a Stripe card payment is only let go once Stripe confirms the cancel")
assert.match(
  read("src/lib/payments/payment-operation-service.ts"),
  /await tx\.promotionRedemption\.updateMany\(\{\s*where: \{ paymentId, status: "RESERVED" \},[\s\S]{0,120}\}\)\s*await releaseSpecialOfferHoldsForAbandonedPayment\(tx, paymentId, now\)/
)
// The module is loaded before the transaction, so the operation's row lock never waits on it.
const operationService = read("src/lib/payments/payment-operation-service.ts")
const abandonStart = operationService.indexOf("export async function abandonProviderCheckoutOperation(")
const importAt = operationService.indexOf('const { releaseSpecialOfferHoldsForAbandonedPayment } = await import("@/lib/special-offers")', abandonStart)
assert.ok(importAt > abandonStart && importAt < operationService.indexOf("await db.$transaction(", abandonStart))
assert.match(offerLib, /export async function releaseSpecialOfferHoldsForAbandonedPayment[\s\S]{0,200}if \(!\(await specialOfferTablesReady\(tx\)\)\) return/, "safe before the SQL is applied")

console.log("Special offer booking page logic passed")

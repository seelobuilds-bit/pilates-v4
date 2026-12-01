import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Special offer links (TASK-879CBD2B): pure rules plus the wiring that makes an offer purchase a
// normal, server-priced pack checkout whose use is counted once and given back on a full refund.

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
const offers = require("../../src/lib/special-offers") as typeof import("../../src/lib/special-offers")
const admin = require("../../src/lib/special-offer-admin") as typeof import("../../src/lib/special-offer-admin")
const flowConfig = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
const returns = require("../../src/lib/gift-claim-return") as typeof import("../../src/lib/gift-claim-return")
const registry = require("../../src/lib/studio-features/registry") as typeof import("../../src/lib/studio-features/registry")
const offerFlowLib = require("../../src/lib/special-offer-flow") as typeof import("../../src/lib/special-offer-flow")
/* eslint-enable @typescript-eslint/no-require-imports */

// The browser-safe parts live in special-offer-flow.ts (the booking page uses them); the server
// library hands out the very same functions, so the checkout and the page can't disagree.
assert.equal(offers.buildSpecialOfferPackOffer, offerFlowLib.buildSpecialOfferPackOffer)
assert.equal(offers.applySpecialOfferToBookingFlow, offerFlowLib.applySpecialOfferToBookingFlow)
assert.equal(offers.isSpecialOfferLinkToken, offerFlowLib.isSpecialOfferLinkToken)

// Link tokens are long and URL-safe.
const token = offers.createSpecialOfferLinkToken()
assert.ok(offers.isSpecialOfferLinkToken(token))
assert.equal(token.length, 24)
assert.equal(offers.isSpecialOfferLinkToken("short"), false)
assert.equal(offers.isSpecialOfferLinkToken("../../etc/passwd-aaaaaaaaaaaaaaaa"), false)

// Prices are one per location, positive, in a real currency; anything else is dropped.
assert.deepEqual(
  offers.parseSpecialOfferPrices([
    { locationId: "donegal", amountMinor: 6000, currency: "EUR" },
    { locationId: "donegal", amountMinor: 1, currency: "eur" },
    { locationId: "enniskillen", amountMinor: 5000, currency: "gbp" },
    { locationId: "broken", amountMinor: -5, currency: "gbp" },
    { locationId: "", amountMinor: 100, currency: "gbp" },
    "nonsense",
  ]),
  [
    { locationId: "donegal", amountMinor: 6000, currency: "eur" },
    { locationId: "enniskillen", amountMinor: 5000, currency: "gbp" },
  ]
)

// Start, end and "End offer" all close the offer with a plain message.
const now = new Date("2026-10-10T12:00:00Z")
const open = { startsAt: null, endsAt: null, endedAt: null }
assert.equal(offers.specialOfferState(open, now), "LIVE")
assert.equal(offers.specialOfferState({ ...open, startsAt: new Date("2026-10-11T00:00:00Z") }, now), "SCHEDULED")
assert.equal(offers.specialOfferState({ ...open, endsAt: new Date("2026-10-10T11:59:00Z") }, now), "ENDED")
assert.equal(offers.specialOfferState({ ...open, endedAt: new Date("2026-10-09T00:00:00Z") }, now), "ENDED")
assert.throws(
  () => offers.assertSpecialOfferOpen({ ...open, endsAt: new Date("2026-10-01T10:00:00Z") }, { now, timeZone: "Europe/Dublin" }),
  /This offer ended on 1 October\./
)
assert.throws(
  () => offers.assertSpecialOfferOpen({ ...open, startsAt: new Date("2026-10-20T10:00:00Z") }, { now, timeZone: "Europe/Dublin" }),
  /This offer starts on 20 October\./
)
assert.throws(() => offers.assertSpecialOfferOpen({ ...open, endedAt: now }, { now }), /This offer has ended\./)

// Limits: total uses first, then uses per customer.
assert.throws(() => offers.assertSpecialOfferUsageAvailable({ maxRedemptions: 10, maxRedemptionsPerClient: 1 }, { total: 10, client: 0 }), /fully claimed/)
assert.throws(() => offers.assertSpecialOfferUsageAvailable({ maxRedemptions: null, maxRedemptionsPerClient: 1 }, { total: 99, client: 1 }), /You've already used this offer\./)
assert.throws(() => offers.assertSpecialOfferUsageAvailable({ maxRedemptions: null, maxRedemptionsPerClient: 2 }, { total: 0, client: 2 }), /2 times, which is the limit/)
offers.assertSpecialOfferUsageAvailable({ maxRedemptions: 10, maxRedemptionsPerClient: 2 }, { total: 9, client: 1 })

// The offer becomes the only thing the class's booking flow can sell, at the offer's own price.
const offerRecord = { id: "offer_1", name: "Welcome back: 4 classes", description: "We miss you", credits: 4, validityDays: 35 }
const packOffer = offers.buildSpecialOfferPackOffer(offerRecord, { locationId: "donegal", amountMinor: 6000, currency: "eur" })
assert.equal(packOffer.id, "special-offer:offer_1")
assert.equal(packOffer.packSize, 4)
assert.equal(packOffer.fixedPrice, 60)
assert.equal(packOffer.expiresAfterDays, 35)
assert.equal(packOffer.autoRenewEnabled, false)
const baseFlow = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: null, classOverride: null, locationId: "donegal", locationName: "Donegal Town" })
const offerFlow = offers.applySpecialOfferToBookingFlow({ ...baseFlow, enabledModes: ["single", "pack", "intro", "recurring"] }, packOffer)
assert.equal(flowConfig.isBookingTypeAllowed(offerFlow, "pack"), true)
for (const mode of ["single", "intro", "recurring"] as const) {
  assert.equal(flowConfig.isBookingTypeAllowed(offerFlow, mode), false, `${mode} must not be sold from an offer link`)
}
assert.equal(flowConfig.resolveBookingFlowOffer(offerFlow, "pack", "pack-10")?.id, packOffer.id, "a browser-sent pack id cannot swap the product")
assert.equal(flowConfig.calculateBookingFlowPrice({ basePrice: 21, bookingType: "pack", flow: offerFlow, offerId: "pack-20" }), 60)

// Campaign links: every offer link in the email is found, nothing else is.
assert.deepEqual(
  offers.extractSpecialOfferLinkTokens(
    `<a href="https://www.thecurrent.app/reformed/offer/${token}">Claim</a>`,
    `Or copy https://www.thecurrent.app/reformed/offer/${token}?utm=x and /reformed/book?promo=CODE`
  ),
  [token]
)
assert.deepEqual(offers.extractSpecialOfferLinkTokens(null, "no links here"), [])
// The booking page address an offer link opens also counts, in text and in HTML.
const bookToken = "Bk7hjIUKy8uEAq4U3UaqG54o"
const htmlToken = "Ht7hjIUKy8uEAq4U3UaqG54o"
assert.deepEqual(
  offers.extractSpecialOfferLinkTokens(
    `Book here: https://www.thecurrent.app/reformed/book?offer=${bookToken}`,
    `<a href="https://www.thecurrent.app/reformed/book?sf_track=abc&amp;offer=${htmlToken}">Claim</a>`,
    "https://www.thecurrent.app/reformed/book?promo=CODE&discount=Zz7hjIUKy8uEAq4U3UaqG54o&coffer=Yy7hjIUKy8uEAq4U3UaqG54o"
  ),
  [bookToken, htmlToken]
)

// Staff form: prices in each location's currency, at least one location, sensible limits.
const scope = {
  locations: [
    { id: "donegal", name: "Donegal Town", currency: "eur" },
    { id: "enniskillen", name: "Enniskillen", currency: "gbp" },
  ],
  classTypeIds: ["beginner"],
  segmentIds: ["winback"],
}
const fields = admin.parseSpecialOfferAdminFields(
  {
    name: "  Welcome back: 4 classes ",
    description: " We miss you ",
    credits: "4",
    validityDays: "35",
    prices: [{ locationId: "donegal", amountMajor: "60" }, { locationId: "enniskillen", amountMajor: "50" }, { locationId: "donegal", amountMajor: "1" }],
    maxRedemptions: "100",
    maxRedemptionsPerClient: "",
    audience: "RECIPIENTS",
    segmentIds: ["winback"],
    classTypeIds: ["beginner"],
    endsAt: "2026-10-31T23:59:00.000Z",
  },
  scope
)
assert.equal(fields.name, "Welcome back: 4 classes")
assert.deepEqual(fields.prices, [
  { locationId: "donegal", amountMinor: 6000, currency: "eur" },
  { locationId: "enniskillen", amountMinor: 5000, currency: "gbp" },
])
assert.equal(fields.maxRedemptionsPerClient, 1, "one per customer unless changed")
assert.equal(fields.audience, "RECIPIENTS")
assert.deepEqual(fields.segmentIds, ["winback"])
assert.deepEqual(
  admin.parseSpecialOfferAdminFields({ name: "Open", credits: 1, prices: [{ locationId: "donegal", amountMajor: 10 }], audience: "ANYONE", segmentIds: ["winback"] }, scope).segmentIds,
  [],
  "customer groups only apply to 'sent to' offers"
)
const invalid = (body: Record<string, unknown>, message: RegExp) =>
  assert.throws(() => admin.parseSpecialOfferAdminFields({ name: "Offer", credits: 2, prices: [{ locationId: "donegal", amountMajor: 20 }], ...body }, scope), message)
// "Unlimited classes for N days" (Reformed, 9 Nov 2026): no class count typed; two a day for the days set.
const unlimited = admin.parseSpecialOfferAdminFields(
  { name: "2 weeks unlimited", unlimited: true, credits: "", validityDays: "14", prices: [{ locationId: "donegal", amountMajor: "30" }], audience: "ANYONE" },
  scope
)
assert.equal(unlimited.unlimited, true)
assert.equal(unlimited.credits, 14, "14 days of unlimited = one class a day, an ordinary 14-class pack underneath")
assert.equal(unlimited.validityDays, 14)
assert.equal(admin.parseSpecialOfferAdminFields({ name: "4 classes", credits: 4, prices: [{ locationId: "donegal", amountMajor: 60 }] }, scope).unlimited, false)
assert.equal(offers.unlimitedOfferCredits(100), 100)
invalid({ unlimited: true, validityDays: "" }, /how many days the unlimited classes last/)
invalid({ unlimited: true, validityDays: "101" }, /Days of unlimited classes must be a whole number from 1 to 100/)
assert.equal(offerFlowLib.describeSpecialOfferTerms({ credits: 14, validityDays: 14, unlimited: true }), "Unlimited classes for 14 days from your first class (one class a day)")
assert.equal(offerFlowLib.describeSpecialOfferTerms({ credits: 4, validityDays: 35 }), "4 classes to use within 35 days")
{
  const pack = offerFlowLib.buildSpecialOfferPackOffer(
    { id: "o1", name: "2 weeks unlimited", description: null, credits: 14, validityDays: 14, unlimited: true },
    { locationId: "donegal", amountMinor: 3000, currency: "eur" }
  )
  assert.equal(pack.packSize, 14, "the checkout grants the worked-out classes")
  // The 14 days start with the first booked class (Charlie, 25 Nov 2026), so no end date at purchase.
  assert.equal(pack.expiresAfterDays, null)
  assert.equal(pack.daysFromFirstClass, 14)
  assert.equal(pack.termsLabel, "Unlimited classes for 14 days from your first class (one class a day)", "customers read 'unlimited', not '14 credits'")
}
const unlimitedSql = read("prisma/sql/add_unlimited_offers_for_referrals.sql")
assert.match(unlimitedSql, /ADD COLUMN IF NOT EXISTS "unlimited" BOOLEAN NOT NULL DEFAULT false/)
assert.doesNotMatch(unlimitedSql, /DROP |ALTER COLUMN/)

invalid({ name: "" }, /Give the offer a name/)
invalid({ credits: 0 }, /Classes included must be a whole number from 1 to 100/)
invalid({ prices: [] }, /Set a price for at least one location/)
invalid({ prices: [{ locationId: "donegal", amountMajor: "0.2" }] }, /must be at least €0\.50/)
invalid({ prices: [{ locationId: "elsewhere", amountMajor: "20" }] }, /isn't part of this studio/)
invalid({ startsAt: "2026-10-10T00:00:00Z", endsAt: "2026-10-09T00:00:00Z" }, /end date must be after the start date/)
invalid({ classTypeIds: ["someone-elses"] }, /class types isn't part of this studio/)
invalid({ audience: "RECIPIENTS", segmentIds: ["someone-elses"] }, /customer groups isn't part of this studio/)

// "Forgot password" may bring a customer back to an offer on the same studio, never anywhere else.
const offerPath = returns.buildSpecialOfferReturnTo("reformed", token)
assert.equal(returns.normalizeClientAuthReturnTo(offerPath, "reformed"), offerPath)
assert.equal(returns.normalizeClientAuthReturnTo(`/riverflow/offer/${token}`, "reformed"), null)
assert.equal(returns.normalizeClientAuthReturnTo(`//evil.example/reformed/offer/${token}`, "reformed"), null)
assert.equal(returns.normalizeClientAuthReturnTo(`https://evil.example/reformed/offer/${token}`, "reformed"), null)
assert.equal(returns.normalizeClientAuthReturnTo("/reformed/offer/short", "reformed"), null)
assert.ok(returns.normalizeClientAuthReturnTo(returns.buildGiftClaimReturnTo("reformed", "a".repeat(40)), "reformed"))
for (const route of ["src/app/api/booking/[subdomain]/forgot-password/route.ts", "src/app/api/booking/[subdomain]/reset-password/route.ts"]) {
  assert.match(read(route), /normalizeClientAuthReturnTo\(body\?\.returnTo, subdomain\)/, `${route} accepts offer return links`)
}

// The switch is built, and only the offer page's own data leaves the server.
const offerLinks = registry.getStudioFeatureDefinition("offers.offerLinks")
assert.ok(offerLinks && !offerLinks.planned && offerLinks.default === true)
assert.equal(registry.getStudioFeatureDefinition("offers.freeWithVoucher"), undefined, "free vouchers have no switch (Charlie, 25 Sep)")
const publicRoute = read("src/app/api/booking/[subdomain]/offers/[token]/route.ts")
// Since Dec 2026 the route reads the offer through the loader shared with the phone apps.
assert.match(publicRoute, /loadSpecialOfferView\(/)
const offerView = read("src/lib/special-offer-view.ts")
assert.match(offerView, /isStudioFeatureOn\(studio\.id, "offers\.offerLinks"\)/)
assert.doesNotMatch(offerView, /getStudioFeatures\(/, "never send every switch to a public page")
assert.doesNotMatch(publicRoute, /getStudioFeatures\(/, "never send every switch to a public page")
assert.doesNotMatch(publicRoute, /linkToken:\s*offer\.linkToken/, "the response does not echo the link token")
assert.match(read("src/lib/special-offer-studio.ts"), /isStudioFeatureOn\(studioId, "offers\.offerLinks"\)/)

// Checkout wiring: server price, one held use, attached to the payment, counted at settlement,
// given back on a full refund, and recorded for every campaign recipient.
const createIntent = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
assert.match(createIntent, /applySpecialOfferCheckoutToFlow\(resolveClassBookingFlowForLocation\(/)
assert.match(createIntent, /reserveSpecialOfferForBookingCheckout\(specialOfferCheckout, \{[\s\S]{0,200}amountMinor: subtotalMinor,/)
assert.equal((createIntent.match(/attachSpecialOfferRedemptionToPayment\(/g) || []).length, 2, "both payment paths attach the held use")
assert.match(createIntent, /releaseSpecialOfferReservation\(specialOfferRedemptionId\)/)
assert.match(read("src/lib/booking-payment-settlement.ts"), /await redeemPromotionForPayment\(tx, payment\.id\)\s*await redeemSpecialOfferForPayment\(tx, payment\.id\)/)
assert.match(read("src/lib/payment-refund-service.ts"), /if \(aggregate\.paymentStatus === "REFUNDED"\) \{[\s\S]{0,700}releaseSpecialOfferForFullyRefundedPayment\(tx, payment\.id\)/)
// Recipients are recorded inside the queue transaction, so no email is queued without them.
const campaignQueue = read("src/lib/campaign-deliveries.ts")
// With an A/B test each version's offer links are recorded for the people who get that version.
assert.match(
  campaignQueue,
  /await tx\.campaignDelivery\.createMany\(\{[\s\S]{0,700}await recordSpecialOfferRecipientsForCampaign\(\{[\s\S]{0,300}clientIds: assigned\.filter\(\(entry\) => entry\.version === version\)\.map\(\(\{ item \}\) => item\.client\.id\),\s*\}, tx\)\s*\}\s*return tx\.campaignDelivery\.count/
)
assert.doesNotMatch(campaignQueue, /recordSpecialOfferRecipientsForCampaign\([\s\S]{0,300}\.catch\(/, "a failed recording must not be swallowed")
const offerLib = read("src/lib/special-offers.ts")
assert.match(offerLib, /SELECT id FROM "SpecialOffer" WHERE id = \$\{input\.offerId\} FOR UPDATE/, "the last use is locked")
// Only holds that can no longer be paid are let go when the customer starts again; a hold tied to a
// payment that may still succeed keeps counting (two tabs can't buy a one-per-customer offer twice).
assert.match(
  offerLib,
  /clientId: input\.clientId,\s*status: "RESERVED",\s*OR: \[\{ paymentId: null \}, \{ payment: \{ is: \{ status: "FAILED" \} \} \}\],\s*\},\s*data: \{ status: "RELEASED"/
)
assert.match(offerLib, /CHECKOUT_IN_PROGRESS[\s\S]{0,120}You've already started paying for this offer\. Finish that payment, or try again in 30 minutes\./)
// Settlement re-checks the limits for a payment whose hold ran out or was let go, before writing,
// and refunds instead of granting when the offer is full.
const settlementSource = read("src/lib/booking-payment-settlement.ts")
const guardAt = settlementSource.indexOf("if (!(await specialOfferUseStillAvailable(tx, payment.id))) {")
assert.ok(guardAt > 0 && guardAt < settlementSource.indexOf("await tx.booking.create("), "the offer guard runs before bookings are written")
assert.match(settlementSource, /specialOfferUseStillAvailable\(tx, payment\.id\)\)\) \{\s*return reserveRollback\("OFFER_LIMIT_REACHED"\)/)
assert.match(offerLib, /export async function specialOfferUseStillAvailable[\s\S]{0,900}redemption\.status === "RESERVED" && redemption\.reservationExpiresAt > now\) return true[\s\S]{0,900}id: \{ not: redemption\.id \}/)
assert.match(read("src/app/api/booking/[subdomain]/confirm-payment/route.ts"), /OFFER_LIMIT_REACHED:\s*"This offer was fully claimed before your payment finished, so your payment is being refunded\."/)
assert.match(offerLib, /async function redeemSpecialOfferForPayment[\s\S]{0,200}specialOfferTablesReady\(tx\)/, "settlement is safe before the SQL is applied")

// The database script is additive, repeatable and locked down.
const sql = read("prisma/sql/add_special_offers_and_free_voucher_option.sql")
for (const table of ["SpecialOffer", "SpecialOfferRedemption", "SpecialOfferRecipient"]) {
  assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS "${table}"`))
  assert.match(sql, new RegExp(`ALTER TABLE public\\."${table}" ENABLE ROW LEVEL SECURITY`))
  assert.match(sql, new RegExp(`REVOKE ALL PRIVILEGES ON TABLE public\\."${table}" FROM anon, authenticated`))
}
assert.match(sql, /ADD COLUMN IF NOT EXISTS "releaseOnFreeCancel" BOOLEAN NOT NULL DEFAULT true/)
assert.doesNotMatch(sql, /DROP |ALTER COLUMN/)

console.log("Special offer link logic passed")

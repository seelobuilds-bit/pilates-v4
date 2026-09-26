import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const readSource = (file: string) => readFileSync(join(root, file), "utf8")

// segments.ts uses the "@/" alias and the Prisma wrapper; resolve the alias and
// stub "@/lib/db" before loading it (same approach as segment-class-type-logic).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  const resolvedRequest = request.startsWith("@/") ? join(root, "src", request.slice(2)) : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

type PaymentRow = {
  id?: string
  clientId: string
  at: Date
  status: string
  origin: string | null
  bookingType: string | null
  kind: string | null
  purchaseKind: string | null
  action?: string | null
  offerId?: string | null
  name?: string | null
  giftOfferId?: string | null
  giftOfferLabel?: string | null
}
type RedemptionRow = { id: string; clientId: string; offerId: string; paymentId: string | null; nameSnapshot: string; redeemedAt: Date | null; createdAt: Date }
let fixtureRedemptions: RedemptionRow[] = []
let fixtureClients: unknown[] = []
let fixturePayments: PaymentRow[] = []
let fixtureMembers: Array<{ clientId: string }> = []
let purchaseQueries = 0
const dbStub = {
  client: { findMany: async () => fixtureClients },
  studio: { findUnique: async () => null },
  clientBookingPlan: { findMany: async () => fixtureMembers },
  specialOfferRedemption: { findMany: async () => fixtureRedemptions },
  $queryRaw: async () => {
    purchaseQueries += 1
    // The real query only returns counted statuses with a purchase plan.
    return fixturePayments
      .filter((row) => ["SUCCEEDED", "PARTIALLY_REFUNDED"].includes(row.status))
      .map((row, index) => ({ id: row.id || `pay_${index}`, ...row }))
  },
}
const dbModulePath = require.resolve(join(root, "src", "lib", "db"))
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { db: dbStub } } as unknown as NodeJS.Module

/* eslint-disable @typescript-eslint/no-require-imports */
const { evaluateSegmentRulesForStudio, describeSegmentCondition, matchesLocationValue } =
  require("../../src/lib/segments") as typeof import("../../src/lib/segments")
const purchases = require("../../src/lib/segment-purchases") as typeof import("../../src/lib/segment-purchases")
/* eslint-enable @typescript-eslint/no-require-imports */

const DAY = 24 * 60 * 60 * 1000
const now = new Date()
const ago = (days: number) => new Date(now.getTime() - days * DAY)

// --- what counts as a purchase ---------------------------------------------------------------
const { classifySegmentPurchase } = purchases
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", bookingType: "intro" }), "intro")
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", bookingType: "pack" }), "pack")
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", bookingType: "recurring" }), "membership")
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", kind: "membership_arrangement" }), "membership", "a membership bought through a pay link counts")
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", bookingType: "single" }), "single")
assert.equal(classifySegmentPurchase({ status: "PARTIALLY_REFUNDED", bookingType: "pack" }), "pack", "a partial refund still leaves a purchase")
assert.equal(classifySegmentPurchase({ status: "REFUNDED", bookingType: "pack" }), null, "a fully refunded purchase does not count")
assert.equal(classifySegmentPurchase({ status: "FAILED", bookingType: "pack" }), null)
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", origin: "GIFT", bookingType: "pack" }), null, "buying a gift for someone else is not moving on")
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", purchaseKind: "gift_credits", bookingType: "pack" }), null)
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", bookingType: null }), null, "renewals and imports carry no purchase plan")
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", kind: "membership_arrangement", action: "COLLECT_HISTORIC_ONLY" }), null, "collecting old fees is not buying a membership")
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", kind: "membership_arrangement", action: "COLLECT_HISTORIC_AND_RESTART" }), "membership")
assert.equal(classifySegmentPurchase({ status: "SUCCEEDED", kind: "provider_vault_renewal" }), null, "online-course payments are not studio purchases")

// --- the rules ---------------------------------------------------------------------------------
const { matchesPurchaseCondition, firstIntroPurchase } = purchases
const history = (list: Array<[number, "intro" | "pack" | "membership" | "single"]>, hasActiveMembership = false) => ({
  purchases: list.map(([days, category]) => ({ at: ago(days), category })),
  hasActiveMembership,
})
const introOnly = history([[40, "intro"]])
const introThenSingle = history([[40, "intro"], [20, "single"]])
const introThenPack = history([[40, "intro"], [10, "pack"]])
const introThenMembership = history([[40, "intro"], [5, "membership"]], true)
const packBeforeIntroRecord = history([[60, "pack"], [40, "intro"]])
const noIntro = history([[10, "pack"]])
const nothing = history([])

const rule = (field: string, operator: string, value: string | number | null = null) => ({ field, operator, value })
assert.equal(matchesPurchaseCondition(introOnly, rule("intro_purchase", "ever"), now), true)
assert.equal(matchesPurchaseCondition(nothing, rule("intro_purchase", "ever"), now), false)
assert.equal(matchesPurchaseCondition(nothing, rule("intro_purchase", "never"), now), true)
assert.equal(matchesPurchaseCondition(introOnly, rule("intro_purchase", "within_days", "30"), now), false)
assert.equal(matchesPurchaseCondition(introOnly, rule("intro_purchase", "within_days", "45"), now), true)
assert.equal(matchesPurchaseCondition(introOnly, rule("intro_purchase", "before_days", "30"), now), true, "bought more than 30 days ago")
assert.equal(matchesPurchaseCondition(introOnly, rule("intro_purchase", "before_days", "45"), now), false)
assert.equal(firstIntroPurchase(introOnly)?.category, "intro")

const notMoved = rule("bought_since_intro", "has_not", "pack_or_membership")
assert.equal(matchesPurchaseCondition(introOnly, notMoved, now), true, "intro only: in the group")
assert.equal(matchesPurchaseCondition(introThenSingle, notMoved, now), true, "a single class is not moving on (default)")
assert.equal(matchesPurchaseCondition(introThenPack, notMoved, now), false, "a pack after the intro takes them out")
assert.equal(matchesPurchaseCondition(introThenMembership, notMoved, now), false, "a membership after the intro takes them out")
assert.equal(matchesPurchaseCondition(packBeforeIntroRecord, notMoved, now), true, "only purchases after the intro count as moving on")
assert.equal(matchesPurchaseCondition(noIntro, notMoved, now), false, "no intro: never in an intro group")
assert.equal(matchesPurchaseCondition(noIntro, rule("bought_since_intro", "has", "pack_or_membership"), now), false)
assert.equal(matchesPurchaseCondition(introThenSingle, rule("bought_since_intro", "has_not", "any"), now), false, "the studio can count anything as moving on")
assert.equal(matchesPurchaseCondition(introThenPack, rule("bought_since_intro", "has_not", "membership"), now), true, "or only a membership")
assert.equal(matchesPurchaseCondition(introThenPack, rule("bought_since_intro", "has", "pack_or_membership"), now), true)

assert.equal(matchesPurchaseCondition(introThenPack, rule("purchase_recent", "within_days", "pack:14"), now), true)
assert.equal(matchesPurchaseCondition(introThenPack, rule("purchase_recent", "within_days", "pack:7"), now), false)
assert.equal(matchesPurchaseCondition(introThenPack, rule("purchase_recent", "not_within_days", "membership:30"), now), true)
assert.equal(matchesPurchaseCondition(nothing, rule("purchase_recent", "not_within_days", "any:30"), now), true, "never bought counts as not bought recently")
assert.equal(matchesPurchaseCondition(nothing, rule("purchase_recent", "within_days", "any:"), now), false, "a rule without days never matches")
assert.deepEqual(purchases.parsePurchaseRecentValue("pack_or_membership:30"), { kind: "pack_or_membership", days: 30 })
assert.equal(matchesPurchaseCondition(introThenMembership, rule("active_membership", "has"), now), true)
assert.equal(matchesPurchaseCondition(introOnly, rule("active_membership", "has_not"), now), true)

// --- plain words for every purchase rule ------------------------------------------------------
assert.equal(describeSegmentCondition({ field: "intro_purchase", operator: "ever" }), "Bought the intro offer")
assert.equal(describeSegmentCondition(notMoved), "Has not bought a class pack or membership since their intro")
assert.equal(describeSegmentCondition(rule("purchase_recent", "within_days", "membership:30")), "Bought a membership in the last 30 days")
assert.equal(describeSegmentCondition(rule("active_membership", "has_not")), "Does not have an active membership")
assert.equal(describeSegmentCondition({ field: "location", operator: "eq", value: "loc_1", valueLabel: "Donegal Town" }), "Location they book most is Donegal Town")

// --- the ready-made group ------------------------------------------------------------------------
assert.equal(purchases.INTRO_NOT_MOVED_ON_PRESET.name, "Bought the intro offer but nothing since")
assert.deepEqual(
  purchases.INTRO_NOT_MOVED_ON_PRESET.rules.conditions.map((condition) => `${condition.field}:${condition.operator}:${condition.value ?? ""}`),
  ["intro_purchase:ever:", "bought_since_intro:has_not:pack_or_membership"]
)

// --- location: picked from the list (id) or typed in an older group (name) ---------------------
const donegal = { preferredLocationId: "loc_Donegal_01", preferredLocationName: "Donegal Town" }
assert.equal(matchesLocationValue(donegal, "loc_Donegal_01"), true, "a location picked from the list matches by id")
assert.equal(matchesLocationValue(donegal, "loc_donegal_01"), false, "ids are exact")
assert.equal(matchesLocationValue(donegal, "Donegal Town"), true, "Reformed's typed 'Donegal Town' still matches")
assert.equal(matchesLocationValue(donegal, "  donegal town "), true, "typed names ignore case and spaces")
assert.equal(matchesLocationValue(donegal, "Enniskillen"), false)
assert.equal(matchesLocationValue(donegal, ""), false)
assert.equal(matchesLocationValue({ preferredLocationId: null, preferredLocationName: null }, "Donegal Town"), false)

// --- end to end through the real evaluator --------------------------------------------------------
// --- "Bought a product" -------------------------------------------------------------------------
{
  const { encodeProductRuleValue, parseProductRuleValue, segmentProductKey, purchaseMatchesProduct, describePurchaseCondition } = purchases
  const welcomeBack = { t: "special" as const, id: "special-offer:ckwelcome01", n: "Welcome back: 4 classes" }
  const encoded = encodeProductRuleValue({ product: welcomeBack, days: 60, nothingSince: true })
  assert.deepEqual(parseProductRuleValue(encoded), { product: welcomeBack, days: 60, nothingSince: true }, "ids containing ':' survive the round trip")
  assert.deepEqual(parseProductRuleValue("not json"), { product: null, days: null, nothingSince: false })
  assert.deepEqual(parseProductRuleValue(JSON.stringify({ product: { t: "special" } })).product, null, "a special offer needs its id")
  assert.equal(segmentProductKey({ t: "pack", id: "pack-10", n: "10 Class Pack" }), segmentProductKey({ t: "pack", id: "pack-10", n: "Ten classes" }), "the id is the identity")
  assert.equal(segmentProductKey({ t: "pack", n: " 10  Class Pack " }), segmentProductKey({ t: "pack", n: "10 class pack" }), "names are compared loosely")

  const at = ago(10)
  const pack10 = { t: "pack" as const, id: "pack-10", n: "10 Class Pack" }
  assert.equal(purchaseMatchesProduct({ at, category: "pack", offerId: "pack-10" }, pack10), true, "credit purchase: by offer id")
  assert.equal(purchaseMatchesProduct({ at, category: "pack", name: "10 class pack" }, pack10), true, "book-and-pay: by name only")
  assert.equal(purchaseMatchesProduct({ at, category: "pack", name: "5 Class Pack" }, pack10), false)
  assert.equal(purchaseMatchesProduct({ at, category: "membership", name: "10 Class Pack" }, pack10), false, "the type must match")
  assert.equal(purchaseMatchesProduct({ at, category: "pack", name: "10 Class Pack", specialOfferId: "x" }, pack10), false, "a special offer is its own product")
  assert.equal(purchaseMatchesProduct({ at, category: "pack", specialOfferId: welcomeBack.id }, welcomeBack), true)
  assert.equal(purchaseMatchesProduct({ at, category: "gift", offerId: "pack-20" }, { t: "gift" }), true, "any gift voucher")
  assert.equal(purchaseMatchesProduct({ at, category: "gift", offerId: "pack-20" }, { t: "gift", id: "pack-5" }), false)
  assert.equal(purchaseMatchesProduct({ at, category: "pack", offerId: "pack-20" }, { t: "gift" }), false, "buying the pack yourself is not a gift")
  assert.equal(purchaseMatchesProduct({ at, category: "single" }, { t: "single" }), true, "any drop-in class")

  const rule = (
    operator: string,
    days: number | null,
    nothingSince: boolean,
    product: import("../../src/lib/segment-purchases").SegmentProduct = welcomeBack
  ) => ({
    field: "purchased_product",
    operator,
    value: encodeProductRuleValue({ product, days, nothingSince }),
  })
  const history = (list: Array<Partial<import("../../src/lib/segment-purchases").SegmentPurchase> & { days: number }>) => ({
    purchases: list.map(({ days, ...rest }) => ({ category: "pack" as const, ...rest, at: ago(days) })),
    hasActiveMembership: false,
  })
  const tookOffer = history([{ days: 40, id: "p1", specialOfferId: welcomeBack.id }])
  const tookOfferThenPack = history([{ days: 40, id: "p1", specialOfferId: welcomeBack.id }, { days: 5, id: "p2", offerId: "pack-10" }])
  const tookOfferTwice = history([{ days: 90, id: "p0", specialOfferId: welcomeBack.id }, { days: 50, id: "p2", offerId: "pack-10" }, { days: 20, id: "p3", specialOfferId: welcomeBack.id }])
  const twinRecords = history([{ days: 30, id: "p1", specialOfferId: welcomeBack.id }, { days: 29.99, id: "p1", offerId: "special-offer:ckwelcome01" }])
  const giftAfter = history([{ days: 40, id: "p1", specialOfferId: welcomeBack.id }, { days: 3, id: "g1", category: "gift" }])
  const nothing = history([])

  const m = purchases.matchesPurchaseCondition
  assert.equal(m(tookOffer, rule("ever", null, false), now), true)
  assert.equal(m(nothing, rule("ever", null, false), now), false)
  assert.equal(m(nothing, rule("never", null, true), now), true, "never bought it")
  assert.equal(m(tookOffer, rule("never", null, false), now), false)
  assert.equal(m(tookOffer, rule("within_days", 60, false), now), true, "bought in the last 60 days")
  assert.equal(m(tookOffer, rule("within_days", 30, false), now), false)
  assert.equal(m(tookOffer, rule("within_days", null, false), now), false, "a days rule without days never matches")
  assert.equal(m(tookOffer, rule("ever", null, true), now), true, "bought it and nothing since")
  assert.equal(m(tookOfferThenPack, rule("ever", null, true), now), false, "a later purchase of anything takes them out")
  assert.equal(m(tookOfferTwice, rule("ever", null, true), now), true, "anchored on their LATEST purchase of the product")
  assert.equal(m(twinRecords, rule("ever", null, true), now), true, "the same payment recorded twice is one purchase")
  assert.equal(m(giftAfter, rule("ever", null, true), now), true, "a gift bought for someone else is not buying again")
  assert.equal(m(tookOfferThenPack, rule("within_days", 60, true), now), false)

  assert.equal(
    describePurchaseCondition({ ...rule("within_days", 60, true), valueLabel: "Welcome back: 4 classes" }),
    "Bought Welcome back: 4 classes in the last 60 days, and nothing since"
  )
  assert.equal(describePurchaseCondition({ ...rule("never", null, false), valueLabel: "10 Class Pack" }), "Never bought 10 Class Pack")
  assert.equal(describePurchaseCondition({ ...rule("ever", null, false, { t: "gift" }), valueLabel: "Any gift voucher" }), "Bought a gift voucher")
  assert.equal(describePurchaseCondition({ ...rule("never", null, false, { t: "single" }), valueLabel: "Any drop-in class" }), "Never bought a drop-in class")
  assert.equal(describeSegmentCondition({ ...rule("ever", null, false), valueLabel: "Welcome back: 4 classes" }), "Bought Welcome back: 4 classes")
}

async function main() {
  const client = (id: string) => ({
    id, firstName: id, lastName: "Test", email: `${id}@example.com`, phone: null, credits: 0, isActive: true,
    marketingEmailOptIn: true, marketingSmsOptIn: false, createdAt: ago(100), birthday: null, bookings: [], messages: [],
  })
  fixtureClients = [client("introOnly"), client("introThenPack"), client("giftOnly"), client("refundedIntro"), client("never")]
  const pay = (clientId: string, days: number, bookingType: string | null, extra: Partial<PaymentRow> = {}): PaymentRow => ({
    clientId, at: ago(days), status: "SUCCEEDED", origin: "BOOKING", bookingType, kind: null, purchaseKind: null, ...extra,
  })
  fixturePayments = [
    pay("introOnly", 30, "intro"),
    pay("introThenPack", 30, "intro"),
    pay("introThenPack", 3, "pack"),
    pay("giftOnly", 10, "intro", { origin: "GIFT" }),
    pay("refundedIntro", 20, "intro", { status: "REFUNDED" }),
  ]
  fixtureMembers = []

  const evaluated = await evaluateSegmentRulesForStudio("studio_1", purchases.INTRO_NOT_MOVED_ON_PRESET.rules)
  assert.deepEqual(evaluated.clients.map((row) => row.id), ["introOnly"], "only the intro buyer who has not moved on is in the ready-made group")
  assert.equal(evaluated.clients[0].marketingEmailOptIn, true, "group members carry their marketing consent for the 'can be emailed' count")

  // Buying a pack takes them out straight away.
  fixturePayments.push(pay("introOnly", 0, "pack"))
  const afterPurchase = await evaluateSegmentRulesForStudio("studio_1", purchases.INTRO_NOT_MOVED_ON_PRESET.rules)
  assert.deepEqual(afterPurchase.clients.map((row) => row.id), [], "people drop out as soon as they buy a pack")

  // "Bought a product" through the real evaluator: book-and-pay by name, credit purchase by id,
  // special offers via their redemption, gifts from the gift purchase, refunds excluded.
  fixtureClients = [client("bookedByName"), client("creditById"), client("offerTaker"), client("offerThenPack"), client("giver"), client("refunded")]
  fixturePayments = [
    pay("bookedByName", 20, "pack", { id: "b1", name: "10 Class Pack" }),
    pay("creditById", 15, "pack", { id: "c1", kind: "credit_purchase", offerId: "pack-10", name: "10 Class Pack" }),
    pay("offerTaker", 25, "pack", { id: "o1", offerId: "special-offer:ckwelcome01", name: "Welcome back: 4 classes" }),
    pay("offerThenPack", 40, "pack", { id: "o2", offerId: "special-offer:ckwelcome01" }),
    pay("offerThenPack", 4, "pack", { id: "o3", name: "5 Class Pack" }),
    pay("giver", 8, null, { id: "g1", origin: "GIFT", giftOfferId: "pack-20", giftOfferLabel: "20 Class Pack" }),
    pay("refunded", 5, "pack", { id: "r1", name: "10 Class Pack", status: "REFUNDED" }),
  ]
  fixtureRedemptions = [
    { id: "red1", clientId: "offerTaker", offerId: "special-offer:ckwelcome01", paymentId: "o1", nameSnapshot: "Welcome back: 4 classes", redeemedAt: ago(25), createdAt: ago(25) },
    { id: "red2", clientId: "offerThenPack", offerId: "special-offer:ckwelcome01", paymentId: "o2", nameSnapshot: "Welcome back: 4 classes", redeemedAt: ago(40), createdAt: ago(40) },
  ]
  const productRule = (product: import("../../src/lib/segment-purchases").SegmentProduct, operator = "ever", days: number | null = null, nothingSince = false) => ({
    operator: "AND" as const,
    conditions: [{ field: "purchased_product", operator, value: purchases.encodeProductRuleValue({ product, days, nothingSince }) }],
  })
  const ids = async (rules: ReturnType<typeof productRule>) => (await evaluateSegmentRulesForStudio("studio_1", rules)).clients.map((row) => row.id).sort()
  assert.deepEqual(await ids(productRule({ t: "pack", id: "pack-10", n: "10 Class Pack" })), ["bookedByName", "creditById"], "by name and by id; refunds excluded")
  assert.deepEqual(await ids(productRule({ t: "special", id: "special-offer:ckwelcome01", n: "Welcome back: 4 classes" })), ["offerTaker", "offerThenPack"])
  assert.deepEqual(await ids(productRule({ t: "special", id: "special-offer:ckwelcome01" }, "within_days", 60, true)), ["offerTaker"], "and nothing since")
  assert.deepEqual(await ids(productRule({ t: "gift" })), ["giver"], "gift vouchers bought")
  assert.deepEqual(await ids(productRule({ t: "gift", id: "pack-20" })), ["giver"])

  const before = purchaseQueries
  await evaluateSegmentRulesForStudio("studio_1", { operator: "AND", conditions: [{ field: "total_bookings", operator: "gte", value: 0 }] })
  assert.equal(purchaseQueries, before, "groups without purchase rules never load purchases")

  // --- wiring ------------------------------------------------------------------------------------
  const segmentRoute = readSource("src/app/api/studio/segments/[segmentId]/route.ts")
  assert.match(segmentRoute, /rebaselineSegmentJoinedAutomationsForSegment\(existing\.studioId, segmentId\)/, "editing a group never sends a burst of joins-a-group emails")
  assert.match(
    segmentRoute,
    /db\.segment\.update\([\s\S]*db\.automation\.updateMany\(\{\s*where: segmentJoinedWatchersWhere\(existing\.studioId, segmentId\),\s*data: \{ segmentSyncedAt: null \}[\s\S]*await db\.\$transaction\(operations\)/,
    "the new rules and 'start afresh' for watching automations are saved in one transaction"
  )
  assert.match(readSource("src/lib/segments.ts"), /'action' AS "action"/, "purchase rules see the membership link's action")
  const productsRoute = readSource("src/app/api/studio/segments/products/route.ts")
  assert.match(productsRoute, /session\.user\.role !== "OWNER"/, "the product list is owner-only")
  assert.match(productsRoute, /requireStudioFeatureGate\(session\.user\.studioId, "marketingEnabled", "Marketing"\)/)
  const catalogue = readSource("src/lib/segment-products.ts")
  assert.match(catalogue, /resolveClassBookingFlowForLocation\(/, "the list includes per-location and class-type offers")
  assert.match(catalogue, /db\.specialOffer\.findMany/, "special offers are listed")
  assert.match(catalogue, /db\.giftPurchase\.findMany/, "gift vouchers are listed")
  assert.match(catalogue, /No longer on sale, or renamed/, "names from paid history can still be picked")
  const purchasesSource = readSource("src/lib/segment-purchases.ts")
  assert.doesNotMatch(purchasesSource.slice(purchasesSource.indexOf('// --- "Bought a product"')), /split\(/, "product keys are never split on ':'")
  assert.match(segmentRoute, /canReachMarketingClient\("EMAIL", client\)/, "'can be emailed' only counts people who said yes")
  const form = readSource("src/components/studio/segment-form.tsx")
  assert.match(form, /fetch\("\/api\/studio\/locations"\)/, "location is picked from the studio's own list")
  assert.doesNotMatch(form, /e\.g\. Fitzrovia/, "no more typing location names")
  assert.match(form, /method: mode === "edit" \? "PATCH" : "POST"/, "a saved group can be edited")
  const detail = readSource("src/app/(dashboard)/studio/marketing/segments/[segmentId]/page.tsx")
  assert.match(detail, /\/studio\/marketing\/segments\/\$\{segment\.id\}\/edit/, "the group page links to Edit")

  console.log("Segment purchase rules logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

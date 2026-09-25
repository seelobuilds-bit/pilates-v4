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

type PaymentRow = { clientId: string; at: Date; status: string; origin: string | null; bookingType: string | null; kind: string | null; purchaseKind: string | null; action?: string | null }
let fixtureClients: unknown[] = []
let fixturePayments: PaymentRow[] = []
let fixtureMembers: Array<{ clientId: string }> = []
let purchaseQueries = 0
const dbStub = {
  client: { findMany: async () => fixtureClients },
  studio: { findUnique: async () => null },
  clientBookingPlan: { findMany: async () => fixtureMembers },
  $queryRaw: async () => {
    purchaseQueries += 1
    // The real query only returns counted statuses with a purchase plan.
    return fixturePayments.filter((row) => ["SUCCEEDED", "PARTIALLY_REFUNDED"].includes(row.status))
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

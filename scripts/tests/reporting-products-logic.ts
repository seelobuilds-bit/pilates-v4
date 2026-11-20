import assert from "node:assert/strict"
import { buildProductReport, type ProductGrantLike, type MembershipPlanLike } from "../../src/lib/reporting/products"

const now = new Date("2026-11-20T12:00:00.000Z")
const period = { startDate: new Date("2026-10-22T00:00:00.000Z"), endDate: new Date("2026-11-21T00:00:00.000Z") }
const paid = { amount: 1000, currency: "eur", status: "SUCCEEDED", refunds: [] }

let counter = 0
function grant(input: Partial<ProductGrantLike> & { title: string; clientId: string }): ProductGrantLike {
  counter += 1
  const { clientId, ...rest } = input
  return {
    id: `grant-${counter}`,
    kind: "PACK",
    status: "ACTIVE",
    totalCredits: 10,
    remainingCredits: 3,
    startsAt: new Date("2026-11-01T00:00:00.000Z"),
    expiresAt: null,
    grantedAt: new Date("2026-11-01T00:00:00.000Z"),
    amountPaid: 100,
    currency: "eur",
    source: "stripe",
    payment: paid,
    client: { id: clientId, firstName: "A", lastName: clientId, email: `${clientId}@example.test` },
    location: null,
    ...rest,
  }
}

function plan(input: Partial<MembershipPlanLike> & { title: string; clientId: string; status: string }): MembershipPlanLike {
  counter += 1
  const { clientId, ...rest } = input
  return {
    id: `plan-${counter}`,
    kind: "MEMBERSHIP",
    startDate: new Date("2026-10-01T00:00:00.000Z"),
    endDate: null,
    source: "provider_neutral",
    client: { id: clientId },
    ...rest,
  }
}

const grants: ProductGrantLike[] = [
  // Today's products.
  grant({ title: "10 Class Pack", clientId: "c1" }),
  grant({ title: "10 class pack ", clientId: "c2", source: "provider_checkout" }),
  grant({ title: "10 Class Pack", clientId: "c3", remainingCredits: 0 }), // used up
  grant({ title: "10 Class Pack", clientId: "c4", expiresAt: new Date("2026-11-19T00:00:00.000Z") }), // expired
  grant({ title: "10 Class Pack", clientId: "c5", payment: { ...paid, status: "REFUNDED" } }), // refunded: not held, not sold
  grant({ title: "10 Class Pack", clientId: "c6", remainingCredits: 0, grantedAt: new Date("2026-09-01T00:00:00.000Z") }), // sold before the period
  grant({ title: "Intro Offer", clientId: "c7", totalCredits: 4 }),
  grant({ title: "Single Class Credit", clientId: "c8", totalCredits: 1, remainingCredits: 1 }),
  grant({ kind: "MEMBERSHIP", title: "4 Class Membership", clientId: "c9", totalCredits: 4, remainingCredits: 0 }),
  // A product nobody holds now and nobody bought in this period stays out.
  grant({ title: "Welcome Back: 4 classes", clientId: "c10", remainingCredits: 0, grantedAt: new Date("2026-09-28T00:00:00.000Z") }),
  // Carried over from LegitFit.
  grant({ title: "Reformed 1 Class Pass", clientId: "c11", totalCredits: 1, remainingCredits: 1, source: "legitfit", payment: null, grantedAt: new Date("2024-08-01T00:00:00.000Z") }),
  grant({ title: "Reformed 1 Class Pass", clientId: "c12", totalCredits: 1, remainingCredits: 1, source: "legitfit_final_delta", payment: null, grantedAt: new Date("2025-08-01T00:00:00.000Z") }),
  grant({ title: "Reformed 1 Class Pass", clientId: "c13", totalCredits: 1, remainingCredits: 1, source: "legitfit", payment: { ...paid, status: "REFUNDED" }, grantedAt: new Date("2025-02-01T00:00:00.000Z") }),
  grant({ title: "1 Class Pass", clientId: "c11", totalCredits: 1, remainingCredits: 1, source: "legitfit", payment: null, grantedAt: new Date("2026-03-01T00:00:00.000Z") }),
  grant({ title: "Reformed 10 Class Pass", clientId: "c14", remainingCredits: 0, source: "legitfit", payment: null, grantedAt: new Date("2026-03-01T00:00:00.000Z") }),
  // A LegitFit credit sold under the same name as a product sold today joins that product's row,
  // so it is neither listed nor counted in the LegitFit fold-out.
  grant({ title: "10 Class Pack", clientId: "c20", remainingCredits: 5, source: "legitfit", payment: null, grantedAt: new Date("2026-02-01T00:00:00.000Z") }),
  // A LegitFit membership still running: listed with its holder; its credits are not class-pack credits.
  grant({ kind: "MEMBERSHIP", title: "Reformed Membership- 8 Classes", clientId: "c21", totalCredits: 8, remainingCredits: 6, source: "legitfit_dashboard", payment: null, expiresAt: new Date("2026-12-01T00:00:00.000Z") }),
]

const membershipPlans: MembershipPlanLike[] = [
  plan({ title: "4 Class Membership", clientId: "c9", status: "active" }),
  plan({ title: "4 Class Membership", clientId: "c15", status: "ending" }),
  plan({ title: "4 Class Membership", clientId: "c16", status: "pending_payment" }), // not paid yet
  plan({ title: "4 Class Membership", clientId: "c17", status: "manual_review" }),
  plan({ title: "4 Class Membership", clientId: "c18", status: "cancelled" }),
  plan({ title: "Reformed Membership- 4 classes", clientId: "c19", status: "expired", source: "legitfit" }),
]

const report = buildProductReport({
  grants,
  membershipPlans,
  catalogue: [
    { type: "intro", names: ["Intro Offer"] },
    { type: "pack", names: ["10 Class Pack", "Single Class Credit"] },
    { type: "membership", names: ["4 Class Membership"] },
  ],
  period,
  now,
})

const byTitle = new Map(report.products.map((row) => [row.title, row]))
// Most people holding it first; then most sold in the period.
assert.deepEqual(
  report.products.map((row) => row.title),
  ["10 Class Pack", "4 Class Membership", "Intro Offer", "Single Class Credit"]
)

// Spelling differences are one product; refunded, used-up and expired credits are not held.
const pack = byTitle.get("10 Class Pack")!
assert.equal(pack.holderCount, 3) // c1, c2 and the LegitFit holder c20
assert.equal(pack.remainingCredits, 11)
assert.equal(pack.purchaseCount, 6) // all but the refunded one
assert.equal(pack.purchasesInPeriod, 4) // ...and not the September or LegitFit ones
assert.equal(pack.type, "pack")

// Memberships: people paying now (active or ending), not those waiting for a first payment or under review.
const membership = byTitle.get("4 Class Membership")!
assert.equal(membership.holderCount, 2)
assert.equal(membership.type, "membership")

// The studio's own settings say what type a product is (a one-credit pack is a single class).
assert.equal(byTitle.get("Intro Offer")!.type, "intro")
assert.equal(byTitle.get("Single Class Credit")!.type, "single")

// LegitFit carry-overs are kept apart.
assert.deepEqual(
  report.importedProducts.map((row) => [row.title, row.holderCount, row.remainingCredits]),
  [
    ["Reformed 1 Class Pass", 2, 2],
    ["Reformed Membership- 8 Classes", 1, 6],
    ["1 Class Pass", 1, 1],
  ]
)
assert.equal(report.importedProducts[0].type, "single")
// The summary counts the listed rows only: c11, c12 and c21; pack credits 2 + 1 (not the membership's 6).
assert.deepEqual(report.importedSummary, { holderCount: 3, remainingCredits: 3 })
assert.ok(!report.products.some((row) => row.title.startsWith("Reformed")))

// Recent purchases: newest first, without imports or refunded payments.
assert.ok(report.recentPurchases.every((purchase) => !purchase.title.startsWith("Reformed") && purchase.title !== "1 Class Pass"))
assert.ok(!report.recentPurchases.some((purchase) => purchase.client.id === "c5"))

// Without the catalogue, the type comes from the name.
const unnamed = buildProductReport({
  grants: [grant({ title: "Intro offer- 4 Class Pass", clientId: "x1", totalCredits: 4 }), grant({ title: "Single Class Credit", clientId: "x2", totalCredits: 1 })],
  membershipPlans: [],
  period,
  now,
})
assert.deepEqual(
  unnamed.products.map((row) => [row.title, row.type]).sort(),
  [
    ["Intro offer- 4 Class Pass", "intro"],
    ["Single Class Credit", "single"],
  ]
)

console.log("Reporting products logic passed")

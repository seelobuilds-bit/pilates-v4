import assert from "node:assert/strict"
import {
  classifyPlanForPriceMove,
  planBelongsToMembershipOffer,
  validMembershipMovePrice,
  type PriceMoveOffer,
  type PriceMovePlan,
} from "../../src/lib/membership-price-move-rules"

// Dec 2026: Tommy lowered his 8 and 12 class membership prices. Members keep the price they
// joined at; the Products page can move those paying more down to today's price.

const now = new Date("2026-12-05T10:00:00.000Z")
const offer: PriceMoveOffer = { id: "membership-8", label: "8 Class Membership", creditsPerInterval: 8, billingInterval: "week", intervalCount: 4 }

function plan(overrides: Partial<PriceMovePlan> = {}): PriceMovePlan {
  return {
    id: "plan_1",
    title: "8 Class Membership",
    status: "active",
    kind: "MEMBERSHIP",
    pricePerCycle: 110,
    currency: "gbp",
    creditsPerInterval: 8,
    billingInterval: "week",
    billingIntervalCount: 4,
    nextChargeAt: new Date("2026-12-12T10:00:00.000Z"),
    stripeSubscriptionId: null,
    cancelledAt: null,
    metadata: { offerId: "membership-8" },
    ...overrides,
  }
}

// Which members belong to the membership.
assert.equal(planBelongsToMembershipOffer(plan(), offer), true)
assert.equal(planBelongsToMembershipOffer(plan({ metadata: { offerId: "membership-12" } }), offer), false, "stored offer id wins")
assert.equal(planBelongsToMembershipOffer(plan({ metadata: {} }), offer), true, "older purchases match on name")
assert.equal(planBelongsToMembershipOffer(plan({ metadata: null, title: " 8 class membership " }), offer), true)
assert.equal(planBelongsToMembershipOffer(plan({ metadata: {}, title: "4 Class Membership" }), offer), false)
assert.equal(planBelongsToMembershipOffer(plan({ creditsPerInterval: 12 }), offer), false, "different classes")
assert.equal(planBelongsToMembershipOffer(plan({ billingIntervalCount: 1 }), offer), false, "different renewal length")
assert.equal(planBelongsToMembershipOffer(plan({ kind: "PACK" }), offer), false)

// Where each member stands against today's price.
const at = (p: PriceMovePlan, newPrice: number, currency = "gbp") => classifyPlanForPriceMove({ plan: p, newPrice, currency, now })
assert.equal(at(plan(), 100), "pays_more")
assert.equal(at(plan(), 110), "same_price")
assert.equal(at(plan(), 120), "pays_less", "a price rise never touches current members")
assert.equal(at(plan({ pricePerCycle: 110.0000001 }), 110), "same_price", "compared in pence")
assert.equal(at(plan(), 100, "eur"), "other_currency")
assert.equal(at(plan({ status: "pending_payment" }), 100), "pays_more", "a declined renewal still retries")
assert.equal(at(plan({ status: "manual_review", nextChargeAt: null }), 100), "pays_more")
assert.equal(at(plan({ status: "paused" }), 100), "pays_more")
for (const status of ["ending", "expired", "cancelled"]) {
  assert.equal(at(plan({ status }), 100), "not_renewing", status)
}
assert.equal(at(plan({ cancelledAt: now }), 100), "not_renewing")
assert.equal(at(plan({ stripeSubscriptionId: "sub_1" }), 100), "not_renewing", "Stripe-run subscriptions are left alone")
assert.equal(at(plan({ pricePerCycle: null }), 100), "not_renewing")

// A renewal that is due, overdue or being charged is never changed underneath it.
assert.equal(at(plan({ status: "billing" }), 100), "renewing_now")
assert.equal(at(plan({ nextChargeAt: new Date("2026-12-05T10:20:00.000Z") }), 100), "renewing_now")
assert.equal(at(plan({ nextChargeAt: new Date("2026-12-04T10:00:00.000Z") }), 100), "renewing_now", "overdue")
assert.equal(at(plan({ nextChargeAt: new Date("2026-12-05T10:31:00.000Z") }), 100), "pays_more")
assert.equal(at(plan({ nextChargeAt: new Date("2026-12-05T10:20:00.000Z") }), 120), "pays_less", "the gap only matters for a move")

assert.equal(validMembershipMovePrice(100), true)
for (const bad of [0, -1, Number.NaN, Infinity, "100", null, 1_000_000]) assert.equal(validMembershipMovePrice(bad), false, String(bad))

console.log("membership price move rules: ok")

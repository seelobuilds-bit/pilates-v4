import assert from "node:assert/strict"
import {
  collectMarketingPurchaseTypes,
  normalizeMarketingPurchaseType,
} from "../../src/lib/marketing/purchase-history"

assert.equal(normalizeMarketingPurchaseType("recurring"), "membership")
assert.equal(normalizeMarketingPurchaseType(" INTRO "), "intro")
assert.equal(normalizeMarketingPurchaseType("unknown"), null)

assert.deepEqual(
  [...collectMarketingPurchaseTypes({
    payments: [
      { bookingSettlementPlan: { bookingType: "single" } },
      { bookingSettlementPlan: JSON.stringify({ bookingType: "intro" }) },
    ],
    creditGrants: [
      { kind: "PACK", metadata: { bookingType: "pack" } },
      { kind: "MEMBERSHIP", metadata: null },
    ],
    bookingPlans: [{ kind: "subscription" }],
  })].sort(),
  ["intro", "membership", "pack", "single"]
)

assert.deepEqual(
  [...collectMarketingPurchaseTypes({ creditGrants: [{ kind: "PACK", metadata: null }] })],
  [],
  "a legacy pack-shaped grant without purchase metadata must not misclassify an intro offer as a normal pack"
)

console.log("Marketing purchase history logic passed")

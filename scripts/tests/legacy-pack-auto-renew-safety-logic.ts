import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  buildLegacyPackRenewalClaim,
  legacyPackRenewalPaymentMatchesClaim,
  parseLegacyPackRenewalClaim,
} from "../../src/lib/legacy-pack-renewal-safety"

const base = {
  planId: "pack_1",
  studioId: "studio_1",
  clientId: "client_1",
  locationId: "location_1",
  cycleAnchor: "2026-08-04T10:00:00.000Z",
  amountMinor: 6000,
  pricePerCycle: 60,
  currency: "EUR",
  credits: 5,
  expiresAfterDays: 90,
  stripeProcessor: "PRIMARY",
  stripeConnectedAccountId: "acct_studio_1",
  stripeCustomerId: "cus_client_1",
  stripePaymentMethodId: "pm_saved_1",
}

const claim = buildLegacyPackRenewalClaim(base)
assert.equal(claim.currency, "eur")
assert.equal(claim.claimHash.length, 64)
assert.equal(claim.cycleHash.length, 64)
assert.equal(claim.paymentId, `legacy_pack_refill_${claim.cycleHash.slice(0, 32)}`)
assert.equal(claim.stripeIdempotencyKey, `legacy-pack-refill:${claim.cycleHash}`)
assert.deepEqual(buildLegacyPackRenewalClaim({ ...base }), claim)
assert.deepEqual(parseLegacyPackRenewalClaim(JSON.parse(JSON.stringify(claim))), claim)

const nextCycle = buildLegacyPackRenewalClaim({
  ...base,
  cycleAnchor: "2026-08-05T10:00:00.000Z",
})
assert.notEqual(nextCycle.paymentId, claim.paymentId)

for (const changed of [
  { stripeConnectedAccountId: "acct_studio_2" },
  { stripeCustomerId: "cus_client_2" },
  { stripePaymentMethodId: "pm_saved_2" },
  { amountMinor: 6100, pricePerCycle: 61 },
  { credits: 6 },
]) {
  const changedClaim = buildLegacyPackRenewalClaim({ ...base, ...changed })
  assert.equal(
    changedClaim.paymentId,
    claim.paymentId,
    "one plan-and-cycle Payment must remain stable when charge authority changes"
  )
  assert.notEqual(
    changedClaim.claimHash,
    claim.claimHash,
    "authority and commercial changes must still invalidate the exact charge claim"
  )
}

assert.equal(
  parseLegacyPackRenewalClaim({ ...claim, stripePaymentMethodId: "pm_tampered" }),
  null
)
assert.throws(
  () => buildLegacyPackRenewalClaim({ ...base, amountMinor: 0 }),
  /positive safe integer/
)
assert.throws(
  () => buildLegacyPackRenewalClaim({ ...base, amountMinor: 6001 }),
  /price does not match/
)
assert.throws(
  () => buildLegacyPackRenewalClaim({ ...base, cycleAnchor: "tomorrow" }),
  /exact ISO date/
)

const exactPayment = {
  id: claim.paymentId,
  amount: claim.amountMinor,
  currency: claim.currency,
  studioId: claim.studioId,
  clientId: claim.clientId,
  stripeConnectedAccountId: claim.stripeConnectedAccountId,
  stripeProcessor: claim.stripeProcessor,
  origin: "CREDIT_PURCHASE",
  collectionMethod: "CARD_ON_FILE",
}
assert.equal(legacyPackRenewalPaymentMatchesClaim(exactPayment, claim), true)
assert.equal(
  legacyPackRenewalPaymentMatchesClaim(
    { ...exactPayment, collectionMethod: "ONLINE" },
    claim
  ),
  false
)
assert.equal(
  legacyPackRenewalPaymentMatchesClaim(
    { ...exactPayment, stripeConnectedAccountId: "acct_wrong" },
    claim
  ),
  false
)

const source = readFileSync("src/lib/client-booking-plans.ts", "utf8")
const triggerStart = source.indexOf("export async function triggerClientPackAutoRenew")
const triggerEnd = source.indexOf(
  "export async function processDueClientMembershipRebilling",
  triggerStart
)
const trigger = source.slice(triggerStart, triggerEnd)
assert.ok(triggerStart >= 0 && triggerEnd > triggerStart)
assert.match(
  source,
  /claimLegacyStripePackRenewal[\s\S]*SELECT id FROM "ClientBookingPlan"[\s\S]*FOR UPDATE[\s\S]*legacyPackCreditScopeKey[\s\S]*pg_advisory_xact_lock[\s\S]*getClientCreditBalance/,
  "the plan row and exact credit scope must be locked before one refill cycle is claimed"
)
assert.match(
  source,
  /buildLegacyPackRenewalClaim[\s\S]*id: claim\.paymentId[\s\S]*status: "billing"[\s\S]*legacyPackRefill/,
  "the plan-and-cycle claim must durably bind one deterministic Payment before Stripe"
)
assert.match(
  source,
  /amountMinor > rebillingSafety\.maxAmountMinor[\s\S]*amount_cap_exceeded/,
  "legacy pack refills must enforce the same conservative automatic-charge cap"
)
const ownershipCheck = trigger.indexOf("await verifyStripeProcessorCanCharge")
const finalBoundary = trigger.indexOf("await verifyLegacyStripePackProviderBoundary")
const stripeWrite = trigger.indexOf("runtime.stripe.paymentIntents.create")
assert.ok(
  ownershipCheck >= 0 &&
    finalBoundary > ownershipCheck &&
    stripeWrite > finalBoundary,
  "the exact local identity must be re-read after account verification and immediately before the Stripe write"
)
assert.match(
  source,
  /verifyLegacyStripePackProviderBoundary[\s\S]*sameLegacyPackRenewalClaim\(currentClaim, claim\)[\s\S]*plan\.status === "billing"[\s\S]*plan\.autoRenew[\s\S]*providerBillingAgreements\.length === 0[\s\S]*legacyPackRenewalPaymentMatchesClaim\(payment, claim\)[\s\S]*getClientCreditBalance/,
  "the final boundary must verify the plan, provider authority, Payment, and zero-credit event"
)
assert.match(trigger, /payment_method: renewalClaim\.stripePaymentMethodId/)
assert.match(trigger, /idempotencyKey: renewalClaim\.stripeIdempotencyKey/)
assert.match(trigger, /legacyPackCycleHash: renewalClaim\.cycleHash/)
assert.match(trigger, /legacyPackClaimHash: renewalClaim\.claimHash/)
assert.match(
  trigger,
  /returnedCustomerId[\s\S]*returnedPaymentMethodId[\s\S]*legacyPackCycleHash !== renewalClaim\.cycleHash[\s\S]*legacyPackClaimHash !== renewalClaim\.claimHash[\s\S]*Stripe pack refill identity does not match/,
  "every Stripe result must match the claimed customer, saved card, cycle, and commercial identity before local writes"
)
assert.match(
  trigger,
  /conflictingCycleGrant[\s\S]*legacyPackCycleAnchor[\s\S]*Pack refill cycle is already funded by another payment/,
  "settlement must reject a second grant for the same refill cycle"
)
assert.match(
  source,
  /input\.planKind === "MEMBERSHIP"[\s\S]*status: "ending"[\s\S]*status: "manual_review"[\s\S]*autoRenew: false/,
  "failed or ambiguous pack charges must remain visible as stopped manual-review work"
)
assert.match(
  source,
  /kind = 'PACK'[\s\S]*status IN \('active', 'billing', 'pending_payment', 'payment_method_required', 'authentication_required', 'paused', 'manual_review', 'ending'\)/,
  "a verified replacement purchase must be able to repair an action-required legacy pack instead of creating a duplicate plan"
)
assert.match(
  source,
  /planKind === "PACK"[\s\S]*lockedPlan\.lastRenewedAt &&[\s\S]*lockedPlan\.lastRenewedAt > settlementTime[\s\S]*lockedPlan\.lastRenewedAt[\s\S]*settlementTime/,
  "late webhook recovery must not move a repaired pack back to an older refill cycle"
)

const creditSource = readFileSync("src/lib/location-scoped-credits.ts", "utf8")
assert.match(
  creditSource,
  /findAutoRenewPackPlanForCreditBalance[\s\S]*status: \{ in: \["active", "billing"\] \}/,
  "a worker crash after the durable claim must be re-enterable through the same idempotent cycle"
)

console.log("legacy Stripe pack auto-renew safety logic passed")

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { classifyRecurringScopeCandidate, type ScopeCandidateFacts } from "../../src/lib/payments/recurring-scope-takeover"
import { storedPaymentMandateIsReusableStandingAuthority } from "../../src/lib/payments/provider-recurring-billing-service"
import {
  readRenewalSetupRepairState,
  renewalSetupRepairIsDue,
  renewalSetupRepairRoute,
  RENEWAL_SETUP_REPAIR_ROUND,
} from "../../src/lib/payments/provider-renewal-setup-repair"

// Dec 2026: 7 Reformed members paid for a membership that never renewed.
// Re-buying while an older copy was still on the account switched renewal off
// for good, and re-using a saved card was refused. These are the rules that
// replace that.

const root = process.cwd()
const now = new Date("2026-12-04T12:00:00.000Z")

function plan(overrides: Partial<ScopeCandidateFacts>): ScopeCandidateFacts {
  return {
    status: "active",
    autoRenew: true,
    source: "provider_neutral",
    stripeSubscriptionId: null,
    metadata: null,
    agreements: [{ status: "ACTIVE", billingMode: "CURRENT_SCHEDULED" }],
    openBillingAttempts: 0,
    unsettledPaymentOperations: 0,
    openPaymentLinks: 0,
    heldFutureBookings: 0,
    ...overrides,
  }
}

function run() {
  // Still renewing: the new purchase must not renew as well.
  assert.equal(classifyRecurringScopeCandidate(plan({})), "BLOCKS")
  assert.equal(classifyRecurringScopeCandidate(plan({ status: "billing" })), "BLOCKS")
  assert.equal(classifyRecurringScopeCandidate(plan({ status: "pending_payment" })), "BLOCKS")
  // Active but never set to renew (one paid period): nothing to protect.
  assert.equal(
    classifyRecurringScopeCandidate(plan({ autoRenew: false, source: "provider_neutral_review", agreements: [] })),
    "IGNORED"
  )

  // Cancelled by the member ("ending"): it never charges again. Aisling,
  // Corinne and Emma were blocked by exactly this.
  assert.equal(classifyRecurringScopeCandidate(plan({ status: "ending", autoRenew: false, agreements: [{ status: "CANCELED", billingMode: "CURRENT_SCHEDULED" }] })), "IGNORED")
  // ...unless the payment company still runs a subscription for it.
  assert.equal(classifyRecurringScopeCandidate(plan({ status: "ending", autoRenew: false, stripeSubscriptionId: "sub_1", agreements: [] })), "BLOCKS")
  assert.equal(
    classifyRecurringScopeCandidate(plan({ status: "ending", autoRenew: false, agreements: [{ status: "ACTIVE", billingMode: "PROVIDER_MANAGED" }] })),
    "BLOCKS"
  )

  // Renewal stopped after a failed payment, nothing in flight: replaced.
  for (const status of ["paused", "manual_review", "payment_method_required", "authentication_required"]) {
    assert.equal(classifyRecurringScopeCandidate(plan({ status })), "REPLACEABLE", status)
  }
  // Aoife's old plan: its September card set-up step is stale and moves no
  // money, so it is not counted here (the loader only counts money moves).
  assert.equal(classifyRecurringScopeCandidate(plan({ status: "manual_review", unsettledPaymentOperations: 0 })), "REPLACEABLE")
  // Anything still moving keeps it, so no payment is ever stranded.
  for (const busy of [
    { openBillingAttempts: 1 },
    { unsettledPaymentOperations: 1 },
    { openPaymentLinks: 1 },
    { heldFutureBookings: 1 },
    { stripeSubscriptionId: "sub_2" },
    { agreements: [{ status: "PENDING", billingMode: "CURRENT_SCHEDULED" }] },
    { agreements: [{ status: "BROKEN", billingMode: "CURRENT_SCHEDULED" }] },
    { agreements: [{ status: "ACTIVE", billingMode: "PROVIDER_MANAGED" }] },
  ]) {
    assert.equal(classifyRecurringScopeCandidate(plan({ status: "paused", ...busy })), "BLOCKS", JSON.stringify(busy))
  }
  // Stopped and never set to renew: nothing to take over.
  assert.equal(
    classifyRecurringScopeCandidate(plan({ status: "manual_review", autoRenew: false, source: "provider_neutral_review", agreements: [] })),
    "IGNORED"
  )
  // Finished plans are never looked at.
  for (const status of ["expired", "cancelled"]) assert.equal(classifyRecurringScopeCandidate(plan({ status })), "IGNORED")

  // A card's existing permission covers a new purchase only while it is live
  // and on the same terms.
  const mandate = {
    studioId: "s",
    clientId: "c",
    providerCustomerId: "cust",
    termsTextHash: "a".repeat(64),
    status: "ACTIVE",
    revokedAt: null,
    supersededById: null,
    expiresAt: null,
    externalMandateId: null,
  }
  const expected = { studioId: "s", clientId: "c", providerCustomerId: "cust", termsTextHash: "a".repeat(64), externalMandateId: null, now }
  assert.equal(storedPaymentMandateIsReusableStandingAuthority(mandate, expected), true)
  for (const [label, change] of [
    ["withdrawn", { status: "REVOKED" }],
    ["revoked date", { revokedAt: now }],
    ["replaced", { supersededById: "m2" }],
    ["expired", { expiresAt: now }],
    ["other terms", { termsTextHash: "b".repeat(64) }],
    ["other member", { clientId: "c2" }],
    ["other studio", { studioId: "s2" }],
    ["other customer", { providerCustomerId: "cust2" }],
    ["other provider mandate", { externalMandateId: "mandate_2" }],
  ] as const) {
    assert.equal(storedPaymentMandateIsReusableStandingAuthority({ ...mandate, ...change }, expected), false, label)
  }

  // Repair rounds: tries used up before a fix landed don't count afterwards.
  assert.ok(RENEWAL_SETUP_REPAIR_ROUND >= 2)
  const usedUp = { renewalSetupRepair: { attempts: 3, lastAttemptAt: now.toISOString(), lastError: "Existing stored payment consent is not exact active authority" } }
  assert.deepEqual(readRenewalSetupRepairState(usedUp), { attempts: 0, lastAttemptAt: null, lastError: usedUp.renewalSetupRepair.lastError })
  assert.equal(renewalSetupRepairIsDue(readRenewalSetupRepairState(usedUp), now), true)
  const thisRound = { renewalSetupRepair: { ...usedUp.renewalSetupRepair, round: RENEWAL_SETUP_REPAIR_ROUND } }
  assert.equal(readRenewalSetupRepairState(thisRound).attempts, 3)
  assert.equal(renewalSetupRepairIsDue(readRenewalSetupRepairState(thisRound), now), false)

  // Which plans the repair job looks at.
  const blocked = {
    kind: "MEMBERSHIP",
    status: "manual_review",
    source: "provider_neutral_review",
    metadata: { initialPaymentId: "pay_1", providerCreditRenewalIdentity: { intentOwner: false, activationState: "BLOCKED_DUPLICATE_SCOPE" } },
    agreements: [],
  }
  assert.equal(renewalSetupRepairRoute(blocked), "BLOCKED_DUPLICATE")
  assert.equal(renewalSetupRepairRoute({ ...blocked, metadata: { providerCreditRenewalIdentity: { activationState: "BLOCKED_DUPLICATE_SCOPE" } } }), null, "needs its payment")
  assert.equal(renewalSetupRepairRoute({ ...blocked, status: "active" }), null)
  assert.equal(renewalSetupRepairRoute({ ...blocked, agreements: [{ status: "ACTIVE", billingMode: "CURRENT_SCHEDULED", source: null }] }), null)
  assert.equal(
    renewalSetupRepairRoute({
      ...blocked,
      source: "provider_neutral_setup",
      metadata: { providerBookingRenewalIdentity: { activationState: "AUTHORITY_REVIEW_REQUIRED" } },
      agreements: [{ status: "PAUSED", billingMode: "CURRENT_SCHEDULED", source: "provider_initial_recurring_setup_pending" }],
    }),
    "PLACEHOLDER"
  )

  // Both checkouts, and the repair, use the same rule and take over in the
  // same transaction that decides who renews.
  const settlement = readFileSync(join(root, "src/lib/booking-payment-settlement.ts"), "utf8")
  const credit = readFileSync(join(root, "src/lib/payments/provider-credit-purchase.ts"), "utf8")
  const repair = readFileSync(join(root, "src/lib/payments/provider-renewal-setup-repair.ts"), "utf8")
  for (const [label, source] of [["booking checkout", settlement], ["app/website purchase", credit], ["repair", repair]] as const) {
    assert.match(source, /loadRecurringScope\(tx,/, label)
    assert.match(source, /stopReplacedRecurringPlan\(tx,/, label)
    assert.doesNotMatch(source, /status: \{\s*in: \[[^\]]*"ending"[^\]]*\][\s\S]{0,40}take: 2/, `${label}: no blanket clash list`)
  }
  assert.equal((credit.match(/loadRecurringScope\(tx,/g) || []).length, 2, "membership and pack purchases both use the rule")
  // The repair checks again under lock, after the purchase lock.
  assert.match(repair, /lockClientCreditGrantTransition[\s\S]*FOR UPDATE[\s\S]*loadRecurringScope\(tx, \{ where: scopeWhere, excludePlanId: plan\.id, now \}\)[\s\S]*ANOTHER_PLAN_RENEWS/)

  console.log("recurring scope takeover logic: ok")
}

run()

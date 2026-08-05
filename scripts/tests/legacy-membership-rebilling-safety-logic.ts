import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assessLegacyMembershipRebillingSafety,
  sameLegacyMembershipRebillingChargeIdentity,
} from "../../src/lib/legacy-membership-rebilling-safety"
import { membershipRetryScheduledAt } from "../../src/lib/membership-dunning"

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const now = new Date("2026-08-04T12:00:00.000Z")

function exactRetryPlan(input: {
  status?: "pending_payment" | "billing"
  failedAttempts?: 1 | 2 | 3
  nextRetryAt?: Date
}) {
  const failedAttempts = input.failedAttempts || 1
  const nextAttemptNumber = (failedAttempts + 1) as 2 | 3 | 4
  const nextRetryAt = input.nextRetryAt || new Date(now.getTime() - HOUR_MS)
  const offsetDays = nextAttemptNumber === 2 ? 3 : nextAttemptNumber === 3 ? 5 : 7
  const firstFailedAt = new Date(nextRetryAt.getTime() - offsetDays * DAY_MS)
  const lastFailedAt = new Date(
    firstFailedAt.getTime() + Math.max(0, failedAttempts - 1) * DAY_MS
  )
  const intervalStart = new Date(firstFailedAt.getTime() - HOUR_MS)
  assert.equal(
    membershipRetryScheduledAt(firstFailedAt, nextAttemptNumber).getTime(),
    nextRetryAt.getTime()
  )
  return {
    status: input.status || "pending_payment",
    nextChargeAt: nextRetryAt,
    currentIntervalEnd: intervalStart,
    failedBillingAt: firstFailedAt,
    metadata: {
      membershipRebilling: {
        intervalStart: intervalStart.toISOString(),
        failedAttempts,
        firstFailedAt: firstFailedAt.toISOString(),
        lastFailedAt: lastFailedAt.toISOString(),
        nextRetryAt: nextRetryAt.toISOString(),
        finalFailureAt: null,
        lastFailureMessage: "Insufficient funds",
      },
    },
  }
}

const activeBoundary = assessLegacyMembershipRebillingSafety({
  plan: {
    status: "active",
    nextChargeAt: new Date(now.getTime() - 24 * HOUR_MS),
    currentIntervalEnd: new Date(now.getTime() - 24 * HOUR_MS),
    failedBillingAt: null,
    metadata: {},
  },
  now,
  initialDueWindowHours: 24,
})
assert.equal(activeBoundary.eligible, true, "the exact 24-hour initial boundary stays eligible")

const activePastBoundary = assessLegacyMembershipRebillingSafety({
  plan: {
    status: "active",
    nextChargeAt: new Date(now.getTime() - 24 * HOUR_MS - 1),
    currentIntervalEnd: new Date(now.getTime() - 24 * HOUR_MS - 1),
    failedBillingAt: null,
    metadata: {},
  },
  now,
  initialDueWindowHours: 24,
})
assert.deepEqual(
  {
    eligible: activePastBoundary.eligible,
    quarantine: activePastBoundary.quarantine,
    reason: activePastBoundary.reason,
  },
  {
    eligible: false,
    quarantine: true,
    reason: "AGED_BEYOND_WINDOW",
  },
  "an initial charge even one millisecond beyond the window is quarantined"
)

const validRetry = assessLegacyMembershipRebillingSafety({
  plan: exactRetryPlan({}),
  now,
  initialDueWindowHours: 24,
})
assert.equal(validRetry.eligible, true)
assert.equal(validRetry.eligible && validRetry.billingKind, "RETRY")
assert.equal(validRetry.eligible && validRetry.attemptNumber, 2)

const oldPendingRetryAt = new Date("2000-01-04T00:00:00.000Z")
const oldPending = assessLegacyMembershipRebillingSafety({
  plan: exactRetryPlan({ nextRetryAt: oldPendingRetryAt }),
  now,
  initialDueWindowHours: 24,
})
assert.deepEqual(
  {
    eligible: oldPending.eligible,
    quarantine: oldPending.quarantine,
    reason: oldPending.reason,
  },
  {
    eligible: false,
    quarantine: true,
    reason: "AGED_BEYOND_WINDOW",
  },
  "an arbitrarily old pending-payment row is never treated as catch-up debt"
)

const missingRetryMetadata = assessLegacyMembershipRebillingSafety({
  plan: {
    status: "pending_payment",
    nextChargeAt: new Date(now.getTime() - HOUR_MS),
    currentIntervalEnd: new Date(now.getTime() - 4 * DAY_MS),
    failedBillingAt: new Date(now.getTime() - 3 * DAY_MS),
    metadata: {},
  },
  now,
  initialDueWindowHours: 24,
})
assert.deepEqual(
  {
    eligible: missingRetryMetadata.eligible,
    quarantine: missingRetryMetadata.quarantine,
    reason: missingRetryMetadata.reason,
  },
  {
    eligible: false,
    quarantine: true,
    reason: "RETRY_LINEAGE_MISSING_OR_INVALID",
  }
)

const mismatchedRetry = exactRetryPlan({})
mismatchedRetry.metadata.membershipRebilling.nextRetryAt = new Date(
  mismatchedRetry.nextChargeAt.getTime() - 1
).toISOString()
const mismatchedRetryResult = assessLegacyMembershipRebillingSafety({
  plan: mismatchedRetry,
  now,
  initialDueWindowHours: 24,
})
assert.equal(mismatchedRetryResult.eligible, false)
assert.equal(mismatchedRetryResult.quarantine, true)
assert.equal(mismatchedRetryResult.reason, "RETRY_LINEAGE_MISSING_OR_INVALID")

const staleBillingWithinWindow = assessLegacyMembershipRebillingSafety({
  plan: {
    status: "billing",
    nextChargeAt: new Date(now.getTime() - 23 * HOUR_MS),
    currentIntervalEnd: new Date(now.getTime() - 23 * HOUR_MS),
    failedBillingAt: null,
    metadata: {},
  },
  now,
  initialDueWindowHours: 24,
})
assert.equal(staleBillingWithinWindow.eligible, true)

const staleBillingPastWindow = assessLegacyMembershipRebillingSafety({
  plan: {
    status: "billing",
    nextChargeAt: new Date(now.getTime() - 24 * HOUR_MS - 1),
    currentIntervalEnd: new Date(now.getTime() - 24 * HOUR_MS - 1),
    failedBillingAt: null,
    metadata: {},
  },
  now,
  initialDueWindowHours: 24,
})
assert.equal(staleBillingPastWindow.eligible, false)
assert.equal(staleBillingPastWindow.quarantine, true)
assert.equal(staleBillingPastWindow.reason, "AGED_BEYOND_WINDOW")

const retryAtExactClose = exactRetryPlan({
  nextRetryAt: new Date(now.getTime() - 24 * HOUR_MS),
})
const retryBoundary = assessLegacyMembershipRebillingSafety({
  plan: retryAtExactClose,
  now,
  initialDueWindowHours: 24,
})
assert.equal(retryBoundary.eligible, true, "the exact retry-window boundary is accepted by the safety gate")

const retryPastClose = exactRetryPlan({
  nextRetryAt: new Date(now.getTime() - 24 * HOUR_MS - 1),
})
const retryPastBoundary = assessLegacyMembershipRebillingSafety({
  plan: retryPastClose,
  now,
  initialDueWindowHours: 24,
})
assert.equal(retryPastBoundary.eligible, false)
assert.equal(retryPastBoundary.quarantine, true)

const futureRetry = assessLegacyMembershipRebillingSafety({
  plan: exactRetryPlan({ nextRetryAt: new Date(now.getTime() + HOUR_MS) }),
  now,
  initialDueWindowHours: 24,
})
assert.equal(futureRetry.eligible, false)
assert.equal(futureRetry.quarantine, false)
assert.equal(futureRetry.reason, "NOT_DUE")

assert.equal(
  sameLegacyMembershipRebillingChargeIdentity(validRetry, validRetry),
  true
)
assert.equal(
  sameLegacyMembershipRebillingChargeIdentity(validRetry, activeBoundary),
  false,
  "claim/provider rechecks must preserve the exact cycle and attempt identity"
)

const source = readFileSync(
  join(process.cwd(), "src/lib/client-booking-plans.ts"),
  "utf8"
)
const workerStart = source.indexOf(
  "export async function processDueClientMembershipRebilling"
)
const workerEnd = source.indexOf(
  "export async function recoverFailedClientBookingPlanRenewalPayment",
  workerStart
)
const worker = source.slice(workerStart, workerEnd)
const candidateGate = worker.indexOf(
  "const candidateSafety = assessLegacyMembershipRebillingSafety"
)
const claim = worker.indexOf("const claim =")
const claimedGate = worker.indexOf(
  "const claimedSafety = assessLegacyMembershipRebillingSafety"
)
const boundaryRead = worker.indexOf("const providerBoundaryPlan =")
const boundaryGate = worker.indexOf(
  "const providerBoundarySafety: LegacyMembershipRebillingSafety"
)
const providerStarted = worker.indexOf("providerCallStarted = true")
const stripeRequest = worker.indexOf("runtime.stripe.paymentIntents")

assert.ok(workerStart >= 0 && workerEnd > workerStart)
assert.match(
  source,
  /"INTERNAL_REBILLING_INITIAL_DUE_WINDOW_HOURS",\s*24,\s*24/,
  "configuration must not expand the initial catch-up window beyond 24 hours"
)
assert.match(
  worker,
  /let quarantineCursor: string \| null = null[\s\S]*while \(true\)[\s\S]*take: 500,[\s\S]*cursor: \{ id: quarantineCursor \}[\s\S]*quarantined \+= result\.count/,
  "the quarantine scan must page through the whole actionable legacy backlog"
)
assert.match(
  worker,
  /status: "active",[\s\S]{0,120}nextChargeAt: \{ gte: initialDueCutoff, lte: now \}/,
  "active candidates are bounded in the database query"
)
assert.match(
  worker,
  /status: "pending_payment",[\s\S]{0,120}nextChargeAt: \{ gte: retryDueCutoff, lte: now \}/,
  "pending-payment candidates are bounded by their retry due date"
)
assert.match(
  worker,
  /status: "billing",[\s\S]{0,120}nextChargeAt: \{ gte: oldestBillingDueCutoff, lte: now \}/,
  "stale billing candidates cannot be unlimited arrears"
)
assert.doesNotMatch(
  worker.slice(0, claim),
  /failedBillingAt: \{ lte: now \}/,
  "missing retry metadata must not fall back to an imported failure date"
)
assert.ok(
  candidateGate >= 0 && candidateGate < claim,
  "the pure safety decision must run before the optimistic claim"
)
assert.match(
  worker.slice(claim, claimedGate),
  /updatedAt: plan\.updatedAt[\s\S]*AND: \[chargeableDueWindow\]/,
  "the claim must preserve the assessed snapshot and repeat the bounded query predicate"
)
assert.ok(
  claimedGate > claim && boundaryRead > claimedGate && boundaryGate >= boundaryRead,
  "the claimed row must be re-read and assessed before payment preparation completes"
)
assert.ok(
  boundaryGate < providerStarted && providerStarted < stripeRequest,
  "the final row and retry-lineage recheck must happen before any Stripe payment request"
)
assert.match(
  worker.slice(boundaryGate, providerStarted),
  /sameLegacyMembershipRebillingChargeIdentity\([\s\S]*claimedSafety,[\s\S]*providerBoundarySafety[\s\S]*legacy_rebilling_safety_recheck_failed_before_provider_call/,
  "the provider boundary must fail closed on cycle, attempt, state, or age drift"
)

console.log("Legacy membership rebilling safety logic passed")

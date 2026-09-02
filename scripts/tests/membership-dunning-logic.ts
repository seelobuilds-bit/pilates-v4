import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  classifyMembershipPaymentFailure,
  decideMembershipFailureAction,
  MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS,
  membershipRetryScheduledAt,
  resolveMembershipBillingPeriodEnd,
  resolveMembershipRetrySweep,
} from "../../src/lib/membership-dunning"

const t0 = new Date("2026-07-01T10:00:00.000Z")

assert.equal(
  resolveMembershipBillingPeriodEnd({
    billingPeriodStart: t0,
    billingInterval: "month",
    billingIntervalCount: 1,
    fallbackEnd: t0,
  })?.toISOString(),
  "2026-08-01T10:00:00.000Z",
  "a retry must derive the unpaid period end instead of reusing the paid period end"
)

const lostCard = classifyMembershipPaymentFailure({ declineCode: "lost_card" })
assert.equal(lostCard.bucket, "BLOCKED")
assert.equal(lostCard.decision, "MANUAL_REVIEW_REQUIRED")
assert.equal(
  decideMembershipFailureAction({ classification: lostCard, attemptNumber: 1, originalFailureAt: t0 }).nextRetryAt,
  null
)

const expiredCard = classifyMembershipPaymentFailure({ declineCode: "expired_card" })
assert.equal(expiredCard.bucket, "PERMANENT")
assert.equal(expiredCard.decision, "PAYMENT_METHOD_REQUIRED")
assert.equal(
  decideMembershipFailureAction({ classification: expiredCard, attemptNumber: 1, originalFailureAt: t0 }).nextRetryAt,
  null
)

const blockedOutcome = classifyMembershipPaymentFailure({
  declineCode: "insufficient_funds",
  outcomeType: "blocked",
})
assert.equal(blockedOutcome.bucket, "BLOCKED", "blocked outcome must override the decline code")

const soft = classifyMembershipPaymentFailure({ declineCode: "insufficient_funds" })
assert.equal(soft.bucket, "SOFT")
assert.deepEqual(
  ([2, 3] as const).map((attemptNumber) =>
    membershipRetryScheduledAt(t0, attemptNumber).toISOString()
  ),
  [
    "2026-07-04T10:00:00.000Z",
    "2026-07-06T10:00:00.000Z",
  ]
)

for (const day of [1, 2, 4, 6]) {
  const sweep = resolveMembershipRetrySweep({
    originalFailureAt: t0,
    completedAttemptNumbers: day >= 4 ? [1, 2] : [1],
    now: new Date(t0.getTime() + day * 24 * 60 * 60 * 1000),
  })
  assert.notEqual(sweep.kind, "DUE", `day ${day} must not produce a card request`)
}
for (const [day, completedAttemptNumbers, attemptNumber] of [
  [3, [1], 2],
  [5, [1, 2], 3],
] as const) {
  const sweep = resolveMembershipRetrySweep({
    originalFailureAt: t0,
    completedAttemptNumbers: [...completedAttemptNumbers],
    now: new Date(t0.getTime() + day * 24 * 60 * 60 * 1000),
  })
  assert.equal(sweep.kind, "DUE")
  if (sweep.kind === "DUE") assert.equal(sweep.attemptNumber, attemptNumber)
}

const dayThreePermanent = classifyMembershipPaymentFailure({ declineCode: "invalid_account" })
assert.equal(
  decideMembershipFailureAction({
    classification: dayThreePermanent,
    attemptNumber: 2,
    originalFailureAt: t0,
  }).nextRetryAt,
  null,
  "a permanent decline on a retry must cancel the remaining schedule"
)

const missed = resolveMembershipRetrySweep({
  originalFailureAt: t0,
  completedAttemptNumbers: [1],
  now: new Date("2026-07-06T12:00:00.000Z"),
})
assert.equal(missed.kind, "DUE")
assert.deepEqual(missed.skippedAttemptNumbers, [2])
if (missed.kind === "DUE") assert.equal(missed.attemptNumber, 3)

const exhausted = resolveMembershipRetrySweep({
  originalFailureAt: t0,
  completedAttemptNumbers: [1],
  now: new Date("2026-07-10T12:00:00.000Z"),
})
assert.equal(exhausted.kind, "EXHAUSTED")
assert.deepEqual(exhausted.skippedAttemptNumbers, [2, 3])

const warnings: Array<Record<string, string | null>> = []
const unknown = classifyMembershipPaymentFailure({
  declineCode: "new_issuer_code",
  warn: (_message, context) => warnings.push(context),
})
assert.equal(unknown.bucket, "BLOCKED")
assert.equal(unknown.decision, "MANUAL_REVIEW_REQUIRED")
assert.equal(unknown.unrecognizedCode, true)
assert.equal(warnings.length, 1)

assert.equal(MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS, 3)
assert.equal(
  decideMembershipFailureAction({ classification: soft, attemptNumber: 3, originalFailureAt: t0 }).decision,
  "SUBSCRIPTION_PAUSED"
)

const transactionNotAllowed = classifyMembershipPaymentFailure({
  declineCode: "transaction_not_allowed",
})
assert.equal(
  transactionNotAllowed.bucket,
  "PERMANENT",
  "Stripe documents transaction_not_allowed as a hard decline"
)

for (const providerHardDecline of [
  "CARD_EXPIRED",
  "invalid_card_number",
  "transaction_not_allowed_for_cardholder",
  "INVALID_MANDATE",
] as const) {
  assert.equal(
    classifyMembershipPaymentFailure({ declineCode: providerHardDecline }).bucket,
    "PERMANENT",
    `${providerHardDecline} must not enter the automatic retry schedule`
  )
}
for (const providerSoftDecline of [
  "do_not_honour",
  "refused_by_issuer",
  "technical_error",
] as const) {
  assert.equal(
    classifyMembershipPaymentFailure({ declineCode: providerSoftDecline }).bucket,
    "SOFT",
    `${providerSoftDecline} should use the capped retry schedule`
  )
}
assert.equal(
  classifyMembershipPaymentFailure({ declineCode: "possible_fraud" }).bucket,
  "BLOCKED",
  "a provider fraud decline must require manual review"
)
for (const providerAccountFailure of [
  "AUTHENTICATION_FAILURE",
  "NOT_AUTHORIZED",
  "CARD_PROCESSING_NOT_ENABLED",
  "PROVIDER_REQUEST_REJECTED",
] as const) {
  const classification = classifyMembershipPaymentFailure({
    declineCode: providerAccountFailure,
  })
  assert.equal(classification.bucket, "BLOCKED")
  assert.equal(classification.decision, "MANUAL_REVIEW_REQUIRED")
}
assert.equal(
  classifyMembershipPaymentFailure({ declineCode: "PAYMENT_DENIED" }).bucket,
  "SOFT",
  "PayPal's generic payment denial should use only the capped retry schedule"
)
assert.equal(
  classifyMembershipPaymentFailure({ declineCode: "PAYER_ACTION_REQUIRED" }).decision,
  "AUTHENTICATION_REQUIRED"
)

const root = process.cwd()
const schedulerSource = readFileSync(join(root, "src/lib/client-booking-plans.ts"), "utf8")
const webhookSource = readFileSync(join(root, "src/app/api/webhooks/stripe/route.ts"), "utf8")
const ledgerSql = readFileSync(join(root, "prisma/sql/add_membership_billing_attempt_ledger.sql"), "utf8")
const accountSource = readFileSync(join(root, "src/app/(booking)/[subdomain]/account/page.tsx"), "utf8")

assert.match(
  schedulerSource,
  /idempotencyKey: stripeIdempotencyKey/,
  "each card attempt must use the deterministic Stripe idempotency key"
)
assert.match(
  schedulerSource,
  /clientBookingPlanId_billingPeriodStart_attemptNumber/,
  "the scheduler must claim one ledger row per period and attempt"
)
assert.match(
  ledgerSql,
  /CHECK \("attemptNumber" BETWEEN 1 AND 3\)/,
  "the database must reject attempt numbers outside the global cap"
)
assert.match(
  ledgerSql,
  /UNIQUE INDEX[\s\S]*"clientBookingPlanId", "billingPeriodStart", "attemptNumber"/,
  "the database must reject duplicate scheduler claims"
)
assert.match(
  schedulerSource,
  /"PAYMENT_METHOD_REQUIRED",[\s\S]*"AUTHENTICATION_REQUIRED",[\s\S]*"SUBSCRIPTION_PAUSED"/,
  "member email should be limited to payment-action decisions"
)
assert.match(
  schedulerSource,
  /idempotencyKey: `membership-dunning:\$\{attempt\.id\}:\$\{attempt\.retryDecision\}`/,
  "the action email must be provider-idempotent"
)
assert.match(
  schedulerSource,
  /attempt\.memberNotificationSentAt/,
  "the action email must have a durable sent marker"
)
assert.match(
  webhookSource,
  /recoverFailedClientBookingPlanRenewalPayment/,
  "webhook failure replays must use the same durable dunning decision"
)
assert.match(
  accountSource,
  /This updates the saved card only\. It does not charge the card or restart automatic billing\./,
  "a payment-method update must not silently restart charging"
)

console.log("membership dunning logic tests passed")

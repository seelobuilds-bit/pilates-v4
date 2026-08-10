import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertProviderNeutralRenewalIsDue,
  planProviderNeutralMembershipFailure,
  providerMembershipRenewalBlocksCancellation,
  providerRenewalStatus,
} from "../../src/lib/payments/provider-recurring-billing-safety"
import {
  PROVIDER_MEMBERSHIP_PRE_OPERATION_LEASE_MS,
  PROVIDER_MEMBERSHIP_WRITE_LEASE_MS,
  providerMembershipPauseMatchesInterval,
  providerMembershipPreOperationRecoveryDecision,
} from "../../src/lib/payments/provider-recurring-billing-service"

const firstFailureAt = new Date("2026-08-01T10:00:00.000Z")
const periodStart = new Date("2026-08-01T09:00:00.000Z")
const periodEnd = new Date("2026-09-01T09:00:00.000Z")

const preOperationClaimedAt = new Date(
  firstFailureAt.getTime() - PROVIDER_MEMBERSHIP_PRE_OPERATION_LEASE_MS
)
assert.equal(
  providerMembershipPreOperationRecoveryDecision({
    attemptStatus: "PROCESSING",
    attemptedAt: preOperationClaimedAt,
    paymentId: null,
    paymentOperationId: null,
    paymentOperationStatus: null,
    now: new Date(firstFailureAt.getTime() - 1),
  }),
  "BLOCKED",
  "a live pre-operation owner cannot be raced"
)
assert.equal(
  providerMembershipPreOperationRecoveryDecision({
    attemptStatus: "PROCESSING",
    attemptedAt: preOperationClaimedAt,
    paymentId: null,
    paymentOperationId: null,
    paymentOperationStatus: null,
    now: firstFailureAt,
  }),
  "RECLAIM_BEFORE_RESERVATION",
  "a crash before PaymentOperation reservation is reclaimable after the lease"
)
assert.equal(
  providerMembershipPreOperationRecoveryDecision({
    attemptStatus: "PROCESSING",
    attemptedAt: preOperationClaimedAt,
    paymentId: "payment_exact",
    paymentOperationId: "operation_exact",
    paymentOperationStatus: "RESERVED",
    now: firstFailureAt,
  }),
  "RESUME_RESERVED",
  "a crash after exact reservation resumes the same provider-less operation"
)
assert.equal(
  providerMembershipPreOperationRecoveryDecision({
    attemptStatus: "PROCESSING",
    attemptedAt: preOperationClaimedAt,
    paymentId: "payment_exact",
    paymentOperationId: "operation_exact",
    paymentOperationStatus: "IN_PROGRESS",
    now: firstFailureAt,
  }),
  "BLOCKED",
  "a possible provider write is reconciliation-only"
)
assert.equal(
  providerMembershipPauseMatchesInterval({
    metadata: {
      membershipPause: {
        intervalStart: periodStart.toISOString(),
        intervalEnd: periodEnd.toISOString(),
        requestedAt: firstFailureAt.toISOString(),
        periodOffset: 0,
      },
    },
    intervalStart: periodStart,
    intervalEnd: periodEnd,
  }),
  true
)

const firstFailure = planProviderNeutralMembershipFailure({
  attemptNumber: 1,
  originalFailureAt: firstFailureAt,
  failureCode: "insufficient_funds",
})
assert.equal(firstFailure.action.decision, "RETRY_SCHEDULED")
assert.equal(firstFailure.nextAttemptNumber, 2)
assert.equal(
  firstFailure.action.nextRetryAt?.toISOString(),
  "2026-08-04T10:00:00.000Z"
)

assert.doesNotThrow(() =>
  assertProviderNeutralRenewalIsDue({
    agreementStatus: "ACTIVE",
    agreementMode: "CURRENT_SCHEDULED",
    agreementEffectiveFrom: new Date("2026-07-01T00:00:00.000Z"),
    planAutoRenew: true,
    planStatus: "pending_payment",
    planNextChargeAt: firstFailure.action.nextRetryAt,
    expectedPeriodStart: periodStart,
    billingAttemptNumber: 2,
    billingAttemptScheduledFor: firstFailure.action.nextRetryAt,
    now: new Date("2026-08-04T10:30:00.000Z"),
  })
)
assert.throws(
  () =>
    assertProviderNeutralRenewalIsDue({
      agreementStatus: "ACTIVE",
      agreementMode: "CURRENT_SCHEDULED",
      agreementEffectiveFrom: new Date("2026-07-01T00:00:00.000Z"),
      planAutoRenew: true,
      planStatus: "pending_payment",
      planNextChargeAt: firstFailure.action.nextRetryAt,
      expectedPeriodStart: periodStart,
      billingAttemptNumber: 2,
      billingAttemptScheduledFor: firstFailure.action.nextRetryAt,
      now: new Date("2026-08-05T10:01:00.000Z"),
    }),
  /permitted billing window/
)

// Failure -> scheduled retry -> success ends the chain. A success result never
// asks the scheduler to manufacture another billing attempt.
assert.deepEqual(providerRenewalStatus("SUCCEEDED"), {
  operation: "SUCCEEDED",
  payment: "SUCCEEDED",
  retry: false,
})

const retryOffsets = ([2, 3] as const).map((attemptNumber) => {
  const failure = planProviderNeutralMembershipFailure({
    attemptNumber,
    originalFailureAt: firstFailureAt,
    failureCode: "insufficient_funds",
  })
  return {
    attemptNumber,
    nextAttemptNumber: failure.nextAttemptNumber,
    nextRetryAt: failure.action.nextRetryAt?.toISOString(),
  }
})
assert.deepEqual(retryOffsets, [
  {
    attemptNumber: 2,
    nextAttemptNumber: 3,
    nextRetryAt: "2026-08-06T10:00:00.000Z",
  },
  {
    attemptNumber: 3,
    nextAttemptNumber: 4,
    nextRetryAt: "2026-08-08T10:00:00.000Z",
  },
])

const exhausted = planProviderNeutralMembershipFailure({
  attemptNumber: 4,
  originalFailureAt: firstFailureAt,
  failureCode: "insufficient_funds",
})
assert.equal(exhausted.action.decision, "SUBSCRIPTION_PAUSED")
assert.equal(exhausted.action.nextRetryAt, null)
assert.equal(exhausted.nextAttemptNumber, null)

const permanent = planProviderNeutralMembershipFailure({
  attemptNumber: 1,
  originalFailureAt: firstFailureAt,
  failureCode: "expired_card",
})
assert.equal(permanent.action.decision, "PAYMENT_METHOD_REQUIRED")
assert.equal(permanent.nextAttemptNumber, null)

assert.deepEqual(providerRenewalStatus("PROCESSING"), {
  operation: "OUTCOME_UNKNOWN",
  payment: "PROCESSING",
  retry: false,
})

assert.equal(providerMembershipRenewalBlocksCancellation("IN_PROGRESS"), true)
assert.equal(providerMembershipRenewalBlocksCancellation("REQUIRES_ACTION"), true)
assert.equal(providerMembershipRenewalBlocksCancellation("OUTCOME_UNKNOWN"), true)
assert.equal(providerMembershipRenewalBlocksCancellation("RESERVED"), false)
assert.equal(providerMembershipRenewalBlocksCancellation("RETRYABLE_FAILED"), false)
assert.equal(providerMembershipRenewalBlocksCancellation("SUCCEEDED"), false)

const root = process.cwd()
const service = readFileSync(
  join(root, "src/lib/payments/provider-recurring-billing-service.ts"),
  "utf8"
)
const automationRoute = readFileSync(
  join(root, "src/app/api/internal/automations/run/route.ts"),
  "utf8"
)
const automationCronRoute = readFileSync(
  join(root, "src/app/api/cron/automations/route.ts"),
  "utf8"
)
const chargeStart = service.indexOf(
  "export async function chargeProviderNeutralMembershipPeriod"
)
const workerStart = service.indexOf(
  "export async function processDueProviderNeutralMembershipRebilling"
)
assert.ok(chargeStart >= 0 && workerStart > chargeStart)
const charge = service.slice(chargeStart, workerStart)
const worker = service.slice(workerStart)
assert.match(
  worker,
  /options: \{[\s\S]*planId\?: string[\s\S]*\} = \{\}/,
  "the provider-neutral worker must support an exact-plan certification target"
)
assert.match(
  worker,
  /clientBookingPlanId: options\.planId[\s\S]*clientBookingPlan:[\s\S]*id: options\.planId/,
  "an exact-plan run must constrain attempt recovery and initial agreement candidates"
)
assert.match(
  automationRoute,
  /membershipPlanId[\s\S]*processDueProviderNeutralMembershipRebilling\(1,[\s\S]*planId: requestedMembershipPlanId/,
  "the authenticated automation endpoint must isolate exact membership certification runs"
)
assert.match(
  automationCronRoute,
  /membershipPlanId[\s\S]*body: JSON\.stringify\(\{ membershipPlanId \}\)/,
  "the authorized cron bridge must forward one exact membership target"
)
assert.match(
  charge,
  /provider-membership-renewal-reservation[\s\S]*pg_advisory_xact_lock[\s\S]*const billingAttempt/,
  "simultaneous workers must serialize the deterministic membership operation and Payment reservation"
)
const preWriteClaimStart = charge.indexOf("const preWriteClaim")
const providerWriteStart = charge.indexOf(
  "claimedExecution.adapter.chargeSavedPaymentMethod!"
)
assert.ok(
  preWriteClaimStart >= 0 && providerWriteStart > preWriteClaimStart,
  "the exact authority claim must precede the provider write"
)
const preWriteClaim = charge.slice(preWriteClaimStart, providerWriteStart)
assert.match(
  preWriteClaim,
  /pg_advisory_xact_lock\(hashtextextended\(\$\{authorityLockKey\}/,
  "the claim must share the saved-method invalidation lock"
)
assert.match(
  charge.slice(0, preWriteClaimStart),
  /providerPaymentMethodAuthorityLockKey\(\{[\s\S]*providerAccountId:[\s\S]*externalPaymentMethodId:/,
  "the advisory key must bind the pinned account and external saved method"
)
for (const table of [
  "PaymentProviderAccount",
  "ClientBookingPlan",
  "ProviderBillingAgreement",
  "MembershipBillingAttempt",
  "PaymentOperation",
  "Payment",
  "PaymentProviderCredentialVersion",
  "ProviderCustomer",
  "ProviderPaymentMethod",
  "StoredPaymentMandate",
]) {
  assert.match(
    preWriteClaim,
    new RegExp(`SELECT id FROM \\\"${table}\\\"[\\s\\S]*FOR UPDATE`),
    `${table} must be locked at the last safe pre-write boundary`
  )
}
assert.match(preWriteClaim, /currentAgreement\.cancelAtPeriodEnd/)
assert.match(preWriteClaim, /currentAgreement\.canceledAt === null/)
assert.match(preWriteClaim, /currentPlan\.locationId === plan\.locationId/)
assert.match(preWriteClaim, /currentPlan\.billingInterval === plan\.billingInterval/)
assert.match(preWriteClaim, /currentOperation\.amountMinor === amountMinor/)
assert.match(preWriteClaim, /currentOperation\.currency/)
assert.match(
  preWriteClaim,
  /credentialVersions:[\s\S]*authScheme: true[\s\S]*status: true[\s\S]*validFrom: true[\s\S]*expiresAt: true[\s\S]*revokedAt: true/,
  "the last-safe-point account read must include the credential scheme and liveness fields"
)
assert.match(
  preWriteClaim,
  /paymentProviderAccountHasUsableCredential\(\s*currentAccount,\s*preWriteCheckedAt\s*\)/,
  "membership charging must recheck the provider-supported credential scheme before the write claim"
)
assert.match(preWriteClaim, /exactInitialPaymentProof/)
assert.match(preWriteClaim, /setupPaymentOperation/)
assert.match(
  preWriteClaim,
  /status: "CANCELED"[\s\S]*providerCallAttempted: false/,
  "unsafe drift must close the local ledger without claiming a provider call"
)
assert.match(
  charge,
  /if \(!preWriteClaim\.cancellationWon\) \{[\s\S]*sendMembershipDunningMemberNotification/,
  "a cancellation that wins the row lock must not emit a misleading failed-payment notice"
)
const lastIdentityCheck = preWriteClaim.lastIndexOf(
  "if (!exactIdentity || !boundaryExecution)"
)
const inProgressTransition = preWriteClaim.lastIndexOf('status: "IN_PROGRESS"')
assert.ok(
  lastIdentityCheck >= 0 && inProgressTransition > lastIdentityCheck,
  "IN_PROGRESS may only be persisted after every exact authority check"
)
assert.doesNotMatch(
  preWriteClaim,
  /result:\s*await[\s\S]{0,100}chargeSavedPaymentMethod/,
  "no provider call may occur inside the pre-write claim transaction"
)
assert.doesNotMatch(
  charge.slice(inProgressTransition, providerWriteStart),
  /resolver\.resolve|db\.|\$transaction/,
  "no mutable database or resolver read may sit between IN_PROGRESS and the provider write"
)

assert.match(
  charge,
  /`attempt-\$\{input\.attemptNumber\}`[\s\S]*attemptNumber: input\.attemptNumber/,
  "each retry needs a distinct operation key and request fingerprint"
)
assert.match(
  charge,
  /mapped\.operation === "TERMINAL_FAILED"[\s\S]*recordProviderNeutralMembershipFailureInTransaction/,
  "a definitive provider failure must persist its dunning decision atomically with the provider result"
)
assert.match(
  charge,
  /isDefinitiveProviderPaymentFailure\(error\)[\s\S]*definitiveNoProviderResource: true[\s\S]*status: "TERMINAL_FAILED"[\s\S]*recordProviderNeutralMembershipFailureInTransaction/,
  "an explicit provider rejection without a resource must enter dunning instead of becoming outcome-unknown"
)
assert.match(
  service,
  /nextAttemptNumber[\s\S]*status: "SCHEDULED"[\s\S]*provider_neutral_membership_retry/,
  "a soft decline must create the next durable billing-attempt identity"
)
const failureRecorderStart = service.indexOf(
  "async function recordProviderNeutralMembershipFailureInTransaction"
)
const failureRecorderEnd = service.indexOf(
  "async function markProviderNeutralMembershipSettlementForReview",
  failureRecorderStart
)
const failureRecorder = service.slice(failureRecorderStart, failureRecorderEnd)
assert.match(
  failureRecorder,
  /ProviderBillingAgreement[\s\S]*ORDER BY id FOR UPDATE[\s\S]*activeCurrentAuthorities\.length === 1[\s\S]*activeCurrentAuthorities\[0\]\?\.id === input\.providerBillingAgreementId[\s\S]*exactAuthorityCanContinue/,
  "dunning may continue only while the locked agreement remains the one current active authority"
)
assert.match(
  worker,
  /status: "SCHEDULED"[\s\S]*attemptNumber: \{[\s\S]*gte: 2,[\s\S]*lte: MEMBERSHIP_BILLING_MAX_TOTAL_ATTEMPTS/,
  "the worker may claim only bounded, explicitly scheduled retries"
)
assert.match(
  worker,
  /status: "PROCESSING"[\s\S]*attemptedAt: \{ lte: preOperationRecoveryCutoff \}[\s\S]*paymentOperationId: null[\s\S]*"RESERVED", "RETRYABLE_FAILED"/,
  "both pre-reservation and exact safe-operation crash windows must re-enter the worker"
)
assert.match(
  worker,
  /localSettlementCandidates[\s\S]*status: "SUCCEEDED"[\s\S]*providerFutureReservationCleanup[\s\S]*"TERMINAL_FAILED",[\s\S]*"CANCELED",[\s\S]*"REQUIRES_ACTION"[\s\S]*PROVIDER_RECONCILIATION_PROCESSING_MANUAL_REVIEW/,
  "the scheduled worker must discover paid-but-unsettled and locally terminal membership operations"
)
const successDiscovery = worker.indexOf('status: "SUCCEEDED"')
const unsuccessfulCleanupGate = worker.indexOf(
  "providerFutureReservationCleanup",
  successDiscovery
)
assert.ok(
  successDiscovery >= 0 && unsuccessfulCleanupGate > successDiscovery,
  "late success discovery must bypass any cleanup marker written for an earlier action-required/processing state"
)
assert.match(
  worker,
  /settleSucceededProviderNeutralMembershipRenewalOperation[\s\S]*settleFailedProviderNeutralMembershipRenewalOperation[\s\S]*markProviderSettlementRetryRequired/,
  "local repair must be idempotent, provider-less, and leave a durable terminal retry marker on error"
)
assert.match(
  worker,
  /localSettlementCandidates\.length \+[\s\S]*providerCallsStarted/,
  "local settlement repair must be counted independently without consuming provider-call slots"
)
assert.match(
  service,
  /providerMembershipPauseMatchesInterval[\s\S]*MEMBERSHIP_PERIOD_PAUSED_BEFORE_WRITE[\s\S]*currentPeriodStart: input\.billingPeriodStart[\s\S]*currentPeriodEnd: input\.billingPeriodEnd[\s\S]*kind: "PAUSED"/,
  "an exact one-period pause must advance without a provider call"
)
assert.match(
  worker,
  /claim\.kind === "PAUSED"[\s\S]*releaseUnpaidFutureMembershipReservationBookings[\s\S]*providerCallsStarted \+= 1/,
  "pause cleanup must finish before the provider-call budget is consumed"
)
assert.match(
  preWriteClaim,
  /leaseOwner: providerWriteLeaseOwner[\s\S]*leaseExpiresAt: new Date\([\s\S]*PROVIDER_MEMBERSHIP_WRITE_LEASE_MS/,
  "the custom membership provider write must have a bounded lease"
)
assert.match(
  charge,
  /ownsProviderMembershipWriteLease[\s\S]*leaseOwner: claimedLeaseOwner[\s\S]*leaseExpiresAt: null/,
  "only the active write owner may persist or clear the provider result"
)
assert.match(
  charge,
  /terminalFailure \|\| mapped\.operation === "REQUIRES_ACTION"[\s\S]*releaseFutureBookings/,
  "action-required renewals that stop automatic billing must release unpaid future reservations"
)
assert.equal(PROVIDER_MEMBERSHIP_WRITE_LEASE_MS, 5 * 60 * 1000)
assert.doesNotMatch(
  service.slice(
    service.indexOf('reason: "PROVIDER_WRITE_OUTCOME_UNKNOWN"'),
    service.indexOf("const mapped = providerRenewalStatus")
  ),
  /membershipBillingAttempt\.create|RETRY_SCHEDULED/,
  "an uncertain provider write must not create another charge attempt"
)
assert.match(
  automationRoute,
  /processDueProviderNeutralMembershipRebilling\(workerLimit, \{[\s\S]*maxProviderCallsPerRun:/,
  "the automation worker must actually run provider-neutral renewals"
)
assert.equal(periodEnd.toISOString(), "2026-09-01T09:00:00.000Z")

console.log("provider-neutral membership retry logic tests passed")

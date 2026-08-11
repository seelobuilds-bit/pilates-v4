import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { classifyUnsuccessfulSavedMethodSettlement } from "../../src/lib/payments/provider-checkout-fulfillment"

const terminalFailedMembershipOperation = {
  id: "operation_1",
  type: "CHARGE_SAVED_METHOD",
  status: "TERMINAL_FAILED",
  paymentId: "payment_1",
  providerBillingAgreementId: "agreement_1",
  requestMetadata: null,
  providerBillingAgreement: {
    id: "agreement_1",
    billingMode: "CURRENT_SCHEDULED",
    clientBookingPlanId: "plan_1",
    vaultSubscriberId: null,
    vaultBundleSubscriptionId: null,
  },
  membershipBillingAttempt: {
    paymentId: "payment_1",
    paymentOperationId: "operation_1",
    providerBillingAgreementId: "agreement_1",
    clientBookingPlanId: "plan_1",
  },
} as const

assert.equal(
  classifyUnsuccessfulSavedMethodSettlement(
    terminalFailedMembershipOperation
  ),
  "MEMBERSHIP_RENEWAL",
  "an exact terminal failed membership charge must dispatch to dunning"
)
assert.equal(
  classifyUnsuccessfulSavedMethodSettlement({
    ...terminalFailedMembershipOperation,
    providerBillingAgreement: {
      ...terminalFailedMembershipOperation.providerBillingAgreement,
      vaultSubscriberId: "vault_subscriber_1",
    },
  }),
  "UNCLASSIFIED",
  "an agreement with more than one parent must never be dispatched"
)
assert.equal(
  classifyUnsuccessfulSavedMethodSettlement({
    ...terminalFailedMembershipOperation,
    membershipBillingAttempt: {
      ...terminalFailedMembershipOperation.membershipBillingAttempt,
      paymentId: "different_payment",
    },
  }),
  "UNCLASSIFIED",
  "a failed operation cannot settle a different billing attempt identity"
)
for (const status of ["CANCELED", "REQUIRES_ACTION"] as const) {
  assert.equal(
    classifyUnsuccessfulSavedMethodSettlement({
      ...terminalFailedMembershipOperation,
      status,
    }),
    "MEMBERSHIP_RENEWAL",
    `${status} must reach the same exact local-only lifecycle finalizer`
  )
}

const root = process.cwd()
const plansSource = readFileSync(
  join(root, "src/lib/client-booking-plans.ts"),
  "utf8"
)
const recurringSource = readFileSync(
  join(root, "src/lib/payments/provider-recurring-billing-service.ts"),
  "utf8"
)
const fulfillmentSource = readFileSync(
  join(root, "src/lib/payments/provider-checkout-fulfillment.ts"),
  "utf8"
)
const cancellationServiceSource = readFileSync(
  join(
    root,
    "src/lib/payments/provider-booking-plan-subscription-cancellation.ts"
  ),
  "utf8"
)

const settlementStart = plansSource.indexOf(
  "export async function settleSucceededProviderNeutralMembershipRenewal"
)
const settlementEnd = plansSource.indexOf(
  "export async function recoverSucceededClientBookingPlanRenewalPayment",
  settlementStart
)
assert.ok(
  settlementStart >= 0 && settlementEnd > settlementStart,
  "provider-neutral membership renewals need a dedicated entitlement finalizer"
)
const settlement = plansSource.slice(settlementStart, settlementEnd)

const statusGate = settlement.indexOf('input.result.status !== "SUCCEEDED"')
const transaction = settlement.indexOf("return db.$transaction")
assert.ok(
  statusGate >= 0 && transaction > statusGate,
  "only a verified succeeded provider result may enter the settlement transaction"
)
assert.match(
  settlement,
  /payment\.status === "SUCCEEDED"[\s\S]*operation\.status === "SUCCEEDED"[\s\S]*operation\.providerResourceId === input\.result\.providerPaymentId/,
  "Payment and PaymentOperation must both hold the exact succeeded provider identity"
)
assert.match(
  settlement,
  /providerAccount\.externalMerchantAccountId === input\.result\.accountScopeId[\s\S]*agreement\.billingMode === "CURRENT_SCHEDULED"/,
  "settlement must pin the studio-owned account scope and reject provider-managed agreements"
)
assert.match(
  settlement,
  /providerRenewalRequestMetadataMatches\(operation\.requestMetadata[\s\S]*billingAttempt\.billingPeriodStart\.getTime\(\)[\s\S]*billingAttempt\.attemptNumber === input\.attemptNumber/,
  "operation metadata and the exact billing attempt must agree on period and attempt number"
)

const bookingLock = settlement.indexOf(
  "await lockFutureMembershipReservationBookings"
)
const paymentLock = settlement.indexOf(
  "await lockAndReadRenewalPaymentForWrite",
  bookingLock
)
const operationLock = settlement.indexOf(
  'SELECT id FROM "PaymentOperation"',
  paymentLock
)
const attemptLock = settlement.indexOf(
  'SELECT id FROM "MembershipBillingAttempt"',
  operationLock
)
const grantLock = settlement.indexOf(
  'FROM "ClientCreditGrant" WHERE "paymentId"',
  attemptLock
)
const grantCreate = settlement.indexOf("await grantClientCredits", grantLock)
const futureSettlement = settlement.indexOf(
  "await settleFutureMembershipReservations",
  grantCreate
)
const planLock = settlement.indexOf(
  "await lockAndReadRenewalPlanForSettlement",
  futureSettlement
)
const attemptSucceeded = settlement.indexOf(
  "await tx.membershipBillingAttempt.update",
  planLock
)
const planAdvance = settlement.indexOf(
  "await tx.clientBookingPlan.update",
  attemptSucceeded
)
assert.ok(
  bookingLock >= 0 &&
    paymentLock > bookingLock &&
    operationLock > paymentLock &&
    attemptLock > operationLock &&
    grantLock > attemptLock &&
    grantCreate > grantLock &&
    futureSettlement > grantCreate &&
    planLock > futureSettlement &&
    attemptSucceeded > planLock &&
    planAdvance > attemptSucceeded,
  "settlement must preserve Booking -> Payment/Operation/Attempt -> Grant -> Plan lock and write order"
)
assert.match(
  settlement,
  /reason: "membership_renewal"[\s\S]*status: "SUCCEEDED"[\s\S]*retryDecision: "PAID"[\s\S]*currentIntervalStart: input\.intervalStart[\s\S]*nextChargeAt: input\.intervalEnd/,
  "one transaction must grant the cycle, mark the attempt paid, and advance the plan"
)
assert.match(
  settlement,
  /conflictingCycleGrant[\s\S]*paymentId: \{ not: input\.paymentId \}/,
  "a different Payment funding the same cycle must be treated as a conflict"
)
assert.match(
  settlement,
  /matchingGrantLedger\.length === 1[\s\S]*kind: "ALREADY_SETTLED"/,
  "an exact existing grant is replay-safe only with one exact positive ledger entry"
)
assert.match(
  settlement,
  /const settledLifecycle[\s\S]*settledRenewalPlanLifecycle[\s\S]*mergeMembershipRebillingState\(lockedPlan\.metadata, null\)[\s\S]*\.\.\.settledLifecycle/,
  "fresh pause/cancellation metadata and terminal lifecycle state must survive settlement"
)
assert.match(
  settlement,
  /plan-payment-recovery:[^\n]*input\.planId[\s\S]*PaymentProviderAccount[\s\S]*FOR UPDATE[\s\S]*lockFutureMembershipReservationBookings/,
  "settlement must serialize with payment-method recovery and account switching before locking entitlements"
)
assert.match(
  settlement,
  /providerAccountSettlementTransition[\s\S]*settledRenewalPlanLifecycleAfterProviderTransition[\s\S]*billingFailureMessage: null/,
  "a switch may settle the paid period without clearing the replacement-payment warning or restoring renewal"
)
assert.match(
  plansSource,
  /settledRenewalPlanLifecycleAfterProviderTransition[\s\S]*status:[\s\S]*payment_method_required[\s\S]*autoRenew: false[\s\S]*nextChargeAt: null/,
  "paid settlement after account loss must preserve stopped billing authority"
)
assert.match(
  readFileSync(
    join(root, "src/lib/payments/provider-plan-payment-method-recovery.ts"),
    "utf8"
  ),
  /succeededOperations[\s\S]*membershipBillingAttempt[\s\S]*succeededButUnsettled[\s\S]*succeededProviderPlanRecoveryOperationIsSettled[\s\S]*paid but not fully settled/,
  "replacement authority must wait for any already-successful old-account payment to finish settlement"
)

const chargeStart = recurringSource.indexOf(
  "export async function chargeProviderNeutralMembershipPeriod"
)
const operationRecoveryStart = recurringSource.indexOf(
  "export async function settleSucceededProviderNeutralMembershipRenewalOperation"
)
assert.ok(
  operationRecoveryStart >= 0 && chargeStart > operationRecoveryStart,
  "webhook and reconciliation recovery need an exported operation-id settlement helper"
)
const operationRecovery = recurringSource.slice(
  operationRecoveryStart,
  chargeStart
)
assert.match(
  operationRecovery,
  /operation\.type !== "CHARGE_SAVED_METHOD"[\s\S]*operation\.status !== "SUCCEEDED"[\s\S]*payment\.providerTransactionId !== operation\.providerResourceId/,
  "operation recovery must require an exact succeeded saved-method charge"
)
assert.match(
  operationRecovery,
  /attempt\.paymentOperationId !== operation\.id[\s\S]*attempt\.billingPeriodEnd[\s\S]*completeProviderMembershipEntitlement/,
  "operation recovery must bind the exact billing attempt and reuse the idempotent finalizer"
)
assert.doesNotMatch(
  operationRecovery,
  /chargeSavedPaymentMethod|createPayment|confirmPayment/,
  "operation recovery must never make another provider write"
)

const failedOperationRecoveryStart = recurringSource.indexOf(
  "export async function settleFailedProviderNeutralMembershipRenewalOperation"
)
const failedOperationRecoveryEnd = recurringSource.indexOf(
  "async function claimProviderNeutralMembershipBillingAttempt",
  failedOperationRecoveryStart
)
assert.ok(
  failedOperationRecoveryStart >= 0 &&
    failedOperationRecoveryEnd > failedOperationRecoveryStart,
  "asynchronous failed renewals need a dedicated local-only finalizer"
)
const failedOperationRecovery = recurringSource.slice(
  failedOperationRecoveryStart,
  failedOperationRecoveryEnd
)
assert.match(
  failedOperationRecovery,
  /ClientBookingPlan[\s\S]*ProviderBillingAgreement[\s\S]*MembershipBillingAttempt[\s\S]*PaymentOperation[\s\S]*Payment[\s\S]*FOR UPDATE/,
  "failed settlement must lock the exact plan, agreement, attempt, operation, and payment"
)
assert.match(
  failedOperationRecovery,
  /"TERMINAL_FAILED", "CANCELED", "REQUIRES_ACTION"[\s\S]*payment\.status !== \(locallyReviewable \? "PROCESSING" : "FAILED"\)[\s\S]*attempt\.paymentOperationId !== operation\.id[\s\S]*attempt\.paymentId !== payment\.id[\s\S]*plan\.kind !== "MEMBERSHIP"/,
  "unsuccessful settlement must prove the exact operation, payment state, and membership identity"
)
assert.match(
  failedOperationRecovery,
  /attempt\.status === "FAILED"[\s\S]*kind: "ALREADY_FAILED"[\s\S]*recordProviderNeutralMembershipFailureInTransaction/,
  "failure settlement must be replay-safe and reuse the normal retry policy"
)
assert.match(
  failedOperationRecovery,
  /PROVIDER_RESULT_REQUIRES_ACTION[\s\S]*ALREADY_REVIEW_REQUIRED[\s\S]*operation\.status === "CANCELED" \|\|[\s\S]*operation\.status === "REQUIRES_ACTION"[\s\S]*preservesUnsettledAttempt[\s\S]*status: preservesUnsettledAttempt \? "PROCESSING" : "FAILED"[\s\S]*status: "manual_review"[\s\S]*autoRenew: false/,
  "canceled and action-required results must stop automatic renewal locally and replay idempotently"
)
assert.match(
  failedOperationRecovery,
  /processingManualReviewCutoff[\s\S]*preservesUnsettledAttempt =[\s\S]*actionRequired \|\| processingManualReviewCutoff[\s\S]*completedAt: preservesUnsettledAttempt \? null : completedAt/,
  "a bounded processing cutoff must release reservations without terminalizing an outcome that can still become succeeded"
)
assert.match(
  failedOperationRecovery,
  /const releasedFutureBookingIds =[\s\S]*transition\.decision !== "RETRY_SCHEDULED"[\s\S]*releaseUnpaidFutureMembershipReservationBookings[\s\S]*markProviderMembershipReservationCleanupCompleted[\s\S]*sendMembershipDunningMemberNotification/,
  "fresh and replayed terminal failures must release unpaid reservations when retries stop and notify idempotently"
)
assert.doesNotMatch(
  failedOperationRecovery,
  /transition\.kind === "FAILED"[\s\S]*releaseUnpaidFutureMembershipReservationBookings/,
  "a crash after the failure transaction must not prevent ALREADY_FAILED replay from releasing reservations"
)
assert.doesNotMatch(
  failedOperationRecovery,
  /chargeSavedPaymentMethod|createPayment|confirmPayment/,
  "failed operation settlement must never make another provider write"
)
assert.match(
  fulfillmentSource,
  /"TERMINAL_FAILED", "CANCELED", "REQUIRES_ACTION"[\s\S]*classifyUnsuccessfulSavedMethodSettlement\(persisted\)[\s\S]*settleFailedProviderNeutralMembershipRenewalOperation/,
  "webhook and reconciliation unsuccessful dispatch must invoke the membership finalizer"
)
const charge = recurringSource.slice(chargeStart)
assert.match(
  charge,
  /plan\.creditsPerInterval[\s\S]*toMinorCurrencyAmount\(plan\.pricePerCycle[\s\S]*expectedPeriodEnd\.getTime\(\) !== input\.expectedPeriodEnd\.getTime\(\)[\s\S]*const resolver/,
  "price, credits, currency, and cadence must be checked before the provider boundary"
)
assert.match(
  charge,
  /operation\.status === "SUCCEEDED"[\s\S]*completeProviderMembershipEntitlement/,
  "a succeeded operation replay must repair or verify its entitlement without a second charge"
)
const providerCallTry = charge.indexOf(
  "let result: ReturnType<typeof assertSavedMethodChargeResult>"
)
const mappedResult = charge.indexOf(
  "const mapped = providerRenewalStatus(result.status)",
  providerCallTry
)
const successSettlement = charge.indexOf(
  'if (mapped.operation === "SUCCEEDED")',
  mappedResult
)
assert.ok(
  providerCallTry >= 0 &&
    mappedResult > providerCallTry &&
    successSettlement > mappedResult,
  "provider errors and local entitlement errors must have separate handling boundaries"
)
assert.match(
  charge.slice(providerCallTry, mappedResult),
  /if \(!recordedUnknown\)[\s\S]*current\?\.status === "SUCCEEDED"[\s\S]*completeProviderMembershipEntitlement/,
  "a lost write lease may repair entitlement only when reconciliation already proved success"
)
assert.match(
  charge.slice(successSettlement),
  /completeProviderMembershipEntitlement[\s\S]*mapped\.operation === "OUTCOME_UNKNOWN"[\s\S]*No credits were granted/,
  "processing or unknown results must remain manual reconciliation and grant no entitlement"
)
assert.match(
  recurringSource,
  /markProviderNeutralMembershipSettlementForReview[\s\S]*status: "manual_review"[\s\S]*autoRenew: false[\s\S]*nextChargeAt: null/,
  "settlement gaps must stop another automatic charge while preserving terminal cancellation races"
)

const cancellationStart = plansSource.indexOf(
  "export async function cancelClientBookingPlan"
)
const pauseStart = plansSource.indexOf(
  "export async function pauseClientBookingPlan",
  cancellationStart
)
assert.ok(
  cancellationStart >= 0 && pauseStart > cancellationStart,
  "membership cancellation must have a dedicated provider-safety boundary"
)
const cancellation = plansSource.slice(cancellationStart, pauseStart)
const verifiedProviderCancellation = cancellation.indexOf(
  "await cancelProviderManagedBookingPlanSubscription"
)
const localCancellationTransaction = cancellation.indexOf(
  "const cancellation = await db.$transaction"
)
assert.ok(
  verifiedProviderCancellation >= 0 &&
    localCancellationTransaction > verifiedProviderCancellation,
  "provider-managed cancellation must be canonically verified before local auto-renew is stopped"
)
assert.match(
  cancellationServiceSource,
  /retrieve:[\s\S]*reserve:[\s\S]*cancelAtPeriodEnd:[\s\S]*retrieveSubscription/,
  "provider-managed cancellation must use its pinned operation between exact provider reads"
)
assert.match(
  cancellationServiceSource,
  /status: error\.providerWriteAttempted[\s\S]*"OUTCOME_UNKNOWN"[\s\S]*No local cancellation success was recorded/,
  "an uncertain provider-managed cancellation must fail closed without local success"
)
assert.match(
  cancellation,
  /SELECT id FROM "ClientBookingPlan"[\s\S]*SELECT id FROM "ProviderBillingAgreement"[\s\S]*Booking plan provider identity changed during cancellation/,
  "cancellation must lock and revalidate both the plan and its pinned provider agreement"
)
assert.match(
  cancellation,
  /billingMode === "CURRENT_SCHEDULED"[\s\S]*status:[\s\S]*"PAUSED"[\s\S]*cancelAtPeriodEnd: true[\s\S]*canceledAt:/,
  "a CURRENT-scheduled cancellation must stop its local billing agreement in the same transaction"
)
assert.match(
  recurringSource,
  /claim\.kind === "RETRIES_EXHAUSTED"[\s\S]*releaseUnpaidFutureMembershipReservationBookings[\s\S]*provider_membership_retry_windows_exhausted/,
  "exhausted provider retries must release bookings reserved against the unpaid period"
)
assert.match(
  recurringSource,
  /result\.status === "TERMINAL_FAILED"[\s\S]*sendMembershipDunningMemberNotification\(claim\.billingAttemptId\)/,
  "provider-neutral terminal renewal failures must notify the member through the shared dunning path"
)

console.log("provider membership renewal settlement logic tests passed")

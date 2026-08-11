import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { classifyUnsuccessfulSavedMethodSettlement } from "../../src/lib/payments/provider-checkout-fulfillment"
import {
  providerVaultLocalRecoveryAction,
  resolveSucceededVaultRenewalLifecycle,
} from "../../src/lib/payments/provider-vault-recurring-billing-service"

const now = new Date("2026-08-05T12:00:00.000Z")

assert.equal(
  providerVaultLocalRecoveryAction({ status: "SUCCEEDED", now }),
  "SETTLE_SUCCESS",
  "a committed success must always win over any earlier local cleanup state"
)
assert.equal(
  providerVaultLocalRecoveryAction({
    status: "TERMINAL_FAILED",
    nextRetryAt: null,
    now,
  }),
  "SETTLE_DEFINITIVE_FAILURE"
)
assert.equal(
  providerVaultLocalRecoveryAction({
    status: "TERMINAL_FAILED",
    nextRetryAt: new Date("2026-08-06T12:00:00.000Z"),
    now,
  }),
  "SKIP",
  "a definitive failure with an exact scheduled retry must not be finalized twice"
)
for (const status of ["CANCELED", "REQUIRES_ACTION", "OUTCOME_UNKNOWN"]) {
  assert.equal(
    providerVaultLocalRecoveryAction({ status, now }),
    "PAUSE_UNRESOLVED",
    `${status} must stop another automatic charge without changing the provider outcome`
  )
}
assert.equal(
  providerVaultLocalRecoveryAction({
    status: "IN_PROGRESS",
    attemptCount: 1,
    leaseExpiresAt: new Date("2026-08-05T11:59:59.000Z"),
    lastAttemptAt: new Date("2026-08-05T11:59:00.000Z"),
    now,
  }),
  "PAUSE_UNRESOLVED",
  "an expired provider-write lease must stop a duplicate charge"
)
assert.equal(
  providerVaultLocalRecoveryAction({
    status: "IN_PROGRESS",
    attemptCount: 1,
    leaseExpiresAt: new Date("2026-08-05T12:01:00.000Z"),
    lastAttemptAt: new Date("2026-08-05T11:59:00.000Z"),
    now,
  }),
  "SKIP",
  "a live provider-write owner must not be interrupted"
)
assert.equal(
  providerVaultLocalRecoveryAction({
    status: "IN_PROGRESS",
    attemptCount: 0,
    leaseExpiresAt: new Date("2026-08-05T11:00:00.000Z"),
    now,
  }),
  "SKIP",
  "a row that never crossed the provider-write boundary is not an ambiguous charge"
)
assert.equal(
  providerVaultLocalRecoveryAction({ status: "RETRYABLE_FAILED", now }),
  "SKIP",
  "a pre-write retryable operation remains on its original idempotent execution path"
)
assert.deepEqual(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "succeeded_operation",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: true,
    agreementMetadata: null,
    subscriberStatus: "cancelled",
  }),
  {
    agreementStatus: "PAUSED",
    subscriberStatus: "cancelled",
    cancelAfterPaidPeriod: true,
  },
  "a cancellation that wins after an exact paid charge must preserve cancellation while advancing the paid period"
)
assert.equal(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "succeeded_operation",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: false,
    agreementMetadata: null,
    subscriberStatus: "cancelled",
  }),
  null,
  "an unrelated paused/cancelled shape without cancel-at-period-end must fail closed"
)
assert.deepEqual(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "succeeded_operation",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: false,
    agreementMetadata: {
      source: "provider_vault_rebilling",
      pauseReason: "VAULT_SUCCESS_LOCAL_SETTLEMENT_REQUIRED",
      paymentOperationId: "succeeded_operation",
    },
    subscriberStatus: "paused",
  }),
  {
    agreementStatus: "ACTIVE",
    subscriberStatus: "active",
    cancelAfterPaidPeriod: false,
  },
  "the exact successful operation must recover its own local-settlement pause"
)
assert.equal(
  resolveSucceededVaultRenewalLifecycle({
    paymentOperationId: "different_operation",
    agreementStatus: "PAUSED",
    agreementCancelAtPeriodEnd: false,
    agreementMetadata: {
      source: "provider_vault_rebilling",
      pauseReason: "VAULT_SUCCESS_LOCAL_SETTLEMENT_REQUIRED",
      paymentOperationId: "succeeded_operation",
    },
    subscriberStatus: "paused",
  }),
  null,
  "a different success must never reactivate this operation's pause"
)

const unsuccessfulVault = {
  id: "operation_vault",
  type: "CHARGE_SAVED_METHOD",
  status: "TERMINAL_FAILED",
  paymentId: "payment_vault",
  providerBillingAgreementId: "agreement_vault",
  requestMetadata: { purpose: "CURRENT_SCHEDULED_RENEWAL" },
  providerBillingAgreement: {
    id: "agreement_vault",
    billingMode: "CURRENT_SCHEDULED",
    clientBookingPlanId: null,
    vaultSubscriberId: "vault_subscriber",
    vaultBundleSubscriptionId: null,
  },
  membershipBillingAttempt: null,
}
assert.equal(
  classifyUnsuccessfulSavedMethodSettlement(unsuccessfulVault),
  "VAULT_RENEWAL"
)
assert.equal(
  classifyUnsuccessfulSavedMethodSettlement({
    ...unsuccessfulVault,
    providerBillingAgreement: {
      ...unsuccessfulVault.providerBillingAgreement,
      clientBookingPlanId: "also_membership",
    },
  }),
  "UNCLASSIFIED",
  "an unsuccessful operation with ambiguous entitlement parents must fail closed"
)
assert.equal(
  classifyUnsuccessfulSavedMethodSettlement({
    ...unsuccessfulVault,
    status: "SUCCEEDED",
  }),
  "UNCLASSIFIED",
  "the unsuccessful dispatcher must never own a later successful transition"
)

const root = process.cwd()
const vaultSource = readFileSync(
  join(root, "src/lib/payments/provider-vault-recurring-billing-service.ts"),
  "utf8"
)
const localRecoveryStart = vaultSource.indexOf(
  "export async function processProviderNeutralVaultRenewalLocalRecovery"
)
const localRecoveryEnd = vaultSource.indexOf(
  "async function executePlan",
  localRecoveryStart
)
const localRecoverySource = vaultSource.slice(
  localRecoveryStart,
  localRecoveryEnd
)
assert.ok(localRecoveryStart >= 0 && localRecoveryEnd > localRecoveryStart)
assert.match(
  localRecoverySource,
  /providerPaymentInfrastructureEnabled\(\)[\s\S]*PAYMENT_PROVIDER_INFRASTRUCTURE_DISABLED[\s\S]*paymentOperation\.findMany/,
  "the schema-level infrastructure gate must return before querying provider-neutral tables"
)
assert.doesNotMatch(
  localRecoverySource.slice(
    0,
    localRecoverySource.indexOf("paymentOperation.findMany")
  ),
  /INTERNAL_REBILLING_DISABLED|NO_REBILLING_STUDIOS_ALLOWLISTED/,
  "turning off new rebilling must not strand an already-paid Vault entitlement"
)
assert.match(localRecoverySource, /resolveInternalRebillingAccess/)
assert.match(localRecoverySource, /Math\.max\(1, Math\.min\(200, limit\)\)/)
assert.match(localRecoverySource, /status: "SUCCEEDED"/)
assert.match(localRecoverySource, /status: "TERMINAL_FAILED"/)
assert.match(localRecoverySource, /"CANCELED", "REQUIRES_ACTION", "OUTCOME_UNKNOWN"/)
assert.match(localRecoverySource, /status: "IN_PROGRESS"[\s\S]*attemptCount: \{ gt: 0 \}/)
assert.match(localRecoverySource, /providerCallsStarted: 0/)
assert.doesNotMatch(localRecoverySource, /chargeCurrentScheduledProviderAgreement\(/)
assert.doesNotMatch(localRecoverySource, /getPaymentProviderExecutionResolver/)
assert.doesNotMatch(localRecoverySource, /executePlan\(/)
assert.match(
  localRecoverySource,
  /settleSucceededProviderVaultRenewal[\s\S]*markProviderVaultLocalSuccessComplete/
)
assert.match(
  localRecoverySource,
  /action !== "SETTLE_SUCCESS" &&[\s\S]*resolveInternalRebillingAccess/,
  "only non-success cleanup is subject to the recurring charge allowlist"
)
assert.match(
  localRecoverySource,
  /expectedOperationStatuses: \[loaded\.operation\.status\]/,
  "an unresolved pause must compare-and-lock the exact still-current operation status"
)
assert.match(
  localRecoverySource,
  /action === "SETTLE_DEFINITIVE_FAILURE"[\s\S]*providerVaultFailureHasRecordedSuccessor[\s\S]*skipped \+= 1/,
  "local recovery must not reopen a failed predecessor after its distinct retry exists"
)
assert.match(
  vaultSource,
  /providerVaultFailureHasRecordedSuccessor[\s\S]*path: \["context", "predecessorOperationId"\][\s\S]*equals: input\.operationId/,
  "a consumed Vault failure is identified by the successor's immutable predecessor link"
)

const dueWorkerStart = vaultSource.indexOf(
  "export async function processDueProviderNeutralVaultRebilling"
)
const dueWorkerSource = vaultSource.slice(dueWorkerStart)
assert.ok(
  dueWorkerSource.indexOf("processProviderNeutralVaultRenewalLocalRecovery") <
    dueWorkerSource.indexOf("const retries ="),
  "local recovery must run before the worker discovers a new charge"
)
assert.match(
  vaultSource,
  /DELAYED_VAULT_SUCCESS_PAUSE_REASONS[\s\S]*PROVIDER_WRITE_PERSISTENCE_OUTCOME_UNKNOWN[\s\S]*PROVIDER_RESULT_REQUIRES_ACTION[\s\S]*PROVIDER_RESULT_CANCELED[\s\S]*VAULT_SUCCESS_LOCAL_SETTLEMENT_REQUIRED/,
  "late canonical success must remain settleable after ambiguous, action-required, or canceled cleanup"
)
const executePlanStart = vaultSource.indexOf("async function executePlan")
const executePlanEnd = vaultSource.indexOf(
  "/**\n * Processes only exact client Vault agreements",
  executePlanStart
)
const executePlanSource = vaultSource.slice(executePlanStart, executePlanEnd)
assert.match(
  executePlanSource,
  /charge\.status === "SUCCEEDED"[\s\S]*settleSucceededProviderVaultRenewal[\s\S]*VAULT_SUCCESS_LOCAL_SETTLEMENT_REQUIRED[\s\S]*operationId: charge\.operationId[\s\S]*expectedOperationStatuses: \["SUCCEEDED"\][\s\S]*LOCAL_RECOVERY_REQUIRED/,
  "both initial and retry success-settlement crashes must remain pinned to the succeeded operation"
)
assert.doesNotMatch(
  executePlanSource.slice(
    executePlanSource.indexOf('charge.status === "SUCCEEDED"'),
    executePlanSource.indexOf('charge.status === "TERMINAL_FAILED"')
  ),
  /operationId: predecessorOperationId/,
  "a retry's predecessor must never own cleanup for the newly succeeded charge"
)
assert.match(
  vaultSource,
  /export async function settleFailedProviderVaultRenewalOperation[\s\S]*loadExactProviderVaultRenewalOutcome[\s\S]*TERMINAL_FAILED[\s\S]*recordDefinitiveFailure/
)
assert.match(
  vaultSource,
  /PROVIDER_SETTLEMENT_RETRY_REQUIRED[\s\S]*lastErrorCode: recoveredFailureCode \|\| "VAULT_RENEWAL_FAILED"/,
  "recovering local failure cleanup must preserve its dunning retry schedule when the generic marker is cleared"
)
assert.match(
  vaultSource,
  /status: "ACTIVE"[\s\S]*billingMode: "CURRENT_SCHEDULED"[\s\S]*cancelAtPeriodEnd: false/,
  "only exact active CURRENT authority may retain an automatic retry"
)

const fulfillmentSource = readFileSync(
  join(root, "src/lib/payments/provider-checkout-fulfillment.ts"),
  "utf8"
)
assert.match(
  fulfillmentSource,
  /classifyUnsuccessfulSavedMethodSettlement[\s\S]*VAULT_RENEWAL/
)
assert.match(
  fulfillmentSource,
  /VAULT_RENEWAL[\s\S]*settleFailedProviderVaultRenewalOperation/
)

console.log("provider Vault terminal and crash recovery logic passed")

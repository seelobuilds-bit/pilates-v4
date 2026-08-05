import assert from "node:assert/strict"
import {
  ProviderSwitchSafetyError,
  assessProviderAccountDeactivation,
  assertPaymentOperationRetryIsSafe,
  assertPinnedProviderIdentity,
  planBillingAgreementSwitch,
  PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY,
  providerAccountSettlementTransition,
  providerPackZeroCreditSwitchEvidence,
  providerSwitchCreditPolicy,
} from "../../src/lib/payments/provider-switch-safety"
import {
  providerAccountTransitionExecutionKind,
  storedProviderAccountTransitionMode,
} from "../../src/lib/payments/provider-switch-operation"

assert.doesNotThrow(() => assertPinnedProviderIdentity({
  original: { provider: "STRIPE", providerAccountId: "account_old" },
  attempted: { provider: "STRIPE", providerAccountId: "account_old" },
  operation: "REFUND",
}))
assert.throws(() => assertPinnedProviderIdentity({
  original: { provider: "STRIPE", providerAccountId: "account_old" },
  attempted: { provider: "MOLLIE", providerAccountId: "account_new" },
  operation: "REFUND",
}), ProviderSwitchSafetyError)

assert.throws(() => assertPaymentOperationRetryIsSafe({
  originalProviderAccountId: "account_old",
  retryProviderAccountId: "account_new",
  operationStatus: "RETRYABLE_FAILED",
}), /replacement/)
assert.throws(() => assertPaymentOperationRetryIsSafe({
  originalProviderAccountId: "account_old",
  retryProviderAccountId: "account_old",
  operationStatus: "OUTCOME_UNKNOWN",
}), /reconciled/)

assert.equal(
  providerAccountSettlementTransition({
    agreementStatus: "PAUSED",
    agreementMetadata: {
      providerTransition: {
        transitionReason: "NEW_PAYMENT_DETAILS_REQUIRED_FOR_PROVIDER_SWITCH",
      },
    },
  }),
  "NEW_PAYMENT_DETAILS_REQUIRED_FOR_PROVIDER_SWITCH"
)
assert.equal(
  providerAccountSettlementTransition({
    agreementStatus: "BROKEN",
    agreementMetadata: {
      providerTransition: { transitionReason: "PROVIDER_ACCOUNT_LOST" },
    },
  }),
  "PROVIDER_ACCOUNT_LOST"
)
assert.equal(
  providerAccountSettlementTransition({
    agreementStatus: "ACTIVE",
    agreementMetadata: {
      providerTransition: { transitionReason: "PROVIDER_ACCOUNT_LOST" },
    },
  }),
  null,
  "stale transition metadata must not override a later active authority"
)

const boundary = new Date("2026-09-01T00:00:00.000Z")
assert.deepEqual(planBillingAgreementSwitch({
  oldBillingMode: "CURRENT_SCHEDULED",
  oldStatus: "ACTIVE",
  currentPeriodEnd: boundary,
  newMandateStatus: "ACTIVE",
  newAccountStatus: "ACTIVE",
  now: new Date("2026-08-04T00:00:00.000Z"),
}), {
  oldAgreementAction: "SUPERSEDE_AT_BOUNDARY",
  newAgreementAction: "ACTIVATE_AT_BOUNDARY",
  effectiveAt: boundary,
  reason: null,
})
assert.equal(planBillingAgreementSwitch({
  oldBillingMode: "PROVIDER_MANAGED",
  oldStatus: "ACTIVE",
  currentPeriodEnd: boundary,
  newMandateStatus: null,
  newAccountStatus: "ACTIVE",
}).reason, "NEW_CUSTOMER_MANDATE_REQUIRED")

const packSwitchMetadata = {
  switchBoundary: PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY,
  switchBoundaryVersion: 1,
  paymentMethodRecovery: {
    action: "ACTIVATE_AT_BOUNDARY",
    effectiveAt: null,
    switchBoundary: PROVIDER_PACK_ZERO_CREDIT_SWITCH_BOUNDARY,
    oldAgreementId: "agreement_old",
    setupPaymentOperationId: "setup_operation_1",
    noChargeCreated: true,
  },
}
assert.deepEqual(providerPackZeroCreditSwitchEvidence(packSwitchMetadata), {
  oldAgreementId: "agreement_old",
  setupPaymentOperationId: "setup_operation_1",
})
assert.equal(providerPackZeroCreditSwitchEvidence({
  ...packSwitchMetadata,
  switchBoundary: "SOME_DATE",
}), null)
assert.equal(providerPackZeroCreditSwitchEvidence({
  ...packSwitchMetadata,
  paymentMethodRecovery: {
    ...packSwitchMetadata.paymentMethodRecovery,
    noChargeCreated: false,
  },
}), null)

assert.deepEqual(assessProviderAccountDeactivation({
  activeRoutes: 0,
  inFlightOperations: 0,
  outcomeUnknownOperations: 0,
  activeBillingAgreements: 0,
  pendingRefunds: 0,
  openDisputes: 0,
  activeWebhookEndpoints: 0,
  activeSavedMethods: 0,
  activeMandates: 0,
}), {
  canStopNewPayments: true,
  canDeleteAccount: false,
  canRevokeCredentials: true,
  blockingReasons: [],
})
assert.equal(assessProviderAccountDeactivation({
  activeRoutes: 1,
  inFlightOperations: 2,
  outcomeUnknownOperations: 1,
  activeBillingAgreements: 3,
  pendingRefunds: 0,
  openDisputes: 0,
  activeWebhookEndpoints: 1,
  activeSavedMethods: 0,
  activeMandates: 0,
}).canRevokeCredentials, false)

assert.deepEqual(providerSwitchCreditPolicy(), {
  retainExistingCredits: true,
  recreateCredits: false,
  preserveOriginalPaymentLineage: true,
  revokeOnlyAfterVerifiedRefundOrReversal: true,
})

assert.equal(
  providerAccountTransitionExecutionKind({
    accountStatus: "ACTIVE",
    existingMode: null,
    requestedMode: "PLANNED_SWITCH",
  }),
  "APPLY"
)
assert.equal(
  providerAccountTransitionExecutionKind({
    accountStatus: "DISABLED",
    existingMode: null,
    requestedMode: "ACCOUNT_LOST",
  }),
  "REPAIR_PARTIAL_DISABLE",
  "a raw legacy disable must remain repairable by the safe transition"
)
assert.equal(
  providerAccountTransitionExecutionKind({
    accountStatus: "DISABLED",
    existingMode: "PLANNED_SWITCH",
    requestedMode: "PLANNED_SWITCH",
  }),
  "REPLAY",
  "a repeated safe transition must be idempotent"
)
assert.equal(
  providerAccountTransitionExecutionKind({
    accountStatus: "DISABLED",
    existingMode: "PLANNED_SWITCH",
    requestedMode: "ACCOUNT_LOST",
  }),
  "ESCALATE_TO_ACCOUNT_LOST"
)
assert.equal(
  providerAccountTransitionExecutionKind({
    accountStatus: "DISABLED",
    existingMode: "ACCOUNT_LOST",
    requestedMode: "PLANNED_SWITCH",
  }),
  "REFUSE_ACCOUNT_LOST_DOWNGRADE"
)
assert.equal(
  storedProviderAccountTransitionMode({
    providerTransition: { mode: "ACCOUNT_LOST" },
  }),
  "ACCOUNT_LOST"
)
assert.equal(
  storedProviderAccountTransitionMode({
    providerTransition: { mode: "UNKNOWN" },
  }),
  null
)

console.log("provider switching safety logic passed")

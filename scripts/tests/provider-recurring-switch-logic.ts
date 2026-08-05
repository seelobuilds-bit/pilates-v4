import assert from "node:assert/strict"
import {
  assertProviderNeutralRenewalIsDue,
  assertRecurringAgreementShape,
  assertSavedMethodChargeResult,
  assertStoredPaymentConsent,
  providerRenewalStatus,
} from "../../src/lib/payments/provider-recurring-billing-safety"
import {
  assertProviderAccountTransitionConfirmation,
  buildProviderAccountTransitionPlan,
} from "../../src/lib/payments/provider-switch-operation"

const now = new Date("2026-08-04T12:00:00.000Z")
const periodStart = new Date("2026-08-04T10:00:00.000Z")

assert.doesNotThrow(() =>
  assertStoredPaymentConsent(
    {
      version: 2,
      source: "PUBLIC_CHECKOUT",
      termsTextHash: "a".repeat(64),
      consentedAt: new Date("2026-08-04T09:59:00.000Z"),
      termsUrl: "https://studio.example/recurring-terms",
    },
    now
  )
)
assert.throws(
  () =>
    assertStoredPaymentConsent(
      {
        version: 1,
        source: "PUBLIC_CHECKOUT",
        termsTextHash: "not-a-hash",
        consentedAt: now,
      },
      now
    ),
  /hash/
)
assert.throws(
  () =>
    assertStoredPaymentConsent(
      {
        version: 1,
        source: "PUBLIC_CHECKOUT",
        termsTextHash: "b".repeat(64),
        consentedAt: now,
        termsUrl: "http://studio.example/terms",
      },
      now
    ),
  /HTTPS/
)

assert.doesNotThrow(() =>
  assertRecurringAgreementShape({
    billingMode: "CURRENT_SCHEDULED",
    providerAccountId: "acct_new",
    providerCustomerRefId: "customer_ref",
    providerPaymentMethodRefId: "method_ref",
    storedPaymentMandateId: "mandate_ref",
    externalSubscriptionId: null,
  })
)
assert.throws(
  () =>
    assertRecurringAgreementShape({
      billingMode: "PROVIDER_MANAGED",
      providerAccountId: "acct_new",
      providerCustomerRefId: "customer_ref",
      providerPaymentMethodRefId: "method_ref",
      storedPaymentMandateId: "mandate_ref",
      externalSubscriptionId: null,
    }),
  /external subscription/
)
assert.throws(
  () =>
    assertRecurringAgreementShape({
      billingMode: "CURRENT_SCHEDULED",
      providerAccountId: "acct_new",
      providerCustomerRefId: "customer_ref",
      providerPaymentMethodRefId: null,
      storedPaymentMandateId: null,
      externalSubscriptionId: null,
    }),
  /explicit recurring consent/
)

assert.doesNotThrow(() =>
  assertProviderNeutralRenewalIsDue({
    agreementStatus: "ACTIVE",
    agreementMode: "CURRENT_SCHEDULED",
    agreementEffectiveFrom: new Date("2026-07-01T00:00:00.000Z"),
    planAutoRenew: true,
    planStatus: "active",
    planNextChargeAt: periodStart,
    expectedPeriodStart: periodStart,
    now,
  })
)
assert.throws(
  () =>
    assertProviderNeutralRenewalIsDue({
      agreementStatus: "ACTIVE",
      agreementMode: "CURRENT_SCHEDULED",
      agreementEffectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      planAutoRenew: true,
      planStatus: "active",
      planNextChargeAt: new Date("2026-06-01T00:00:00.000Z"),
      expectedPeriodStart: new Date("2026-06-01T00:00:00.000Z"),
      now,
    }),
  /Old or future/
)
assert.throws(
  () =>
    assertProviderNeutralRenewalIsDue({
      agreementStatus: "ACTIVE",
      agreementMode: "PROVIDER_MANAGED",
      agreementEffectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      planAutoRenew: true,
      planStatus: "active",
      planNextChargeAt: periodStart,
      expectedPeriodStart: periodStart,
      now,
    }),
  /Current-scheduled/
)

const succeeded = assertSavedMethodChargeResult({
  provider: "MOLLIE",
  accountScopeId: "merchant_1",
  amountMinor: 4900,
  currency: "eur",
  result: {
    provider: "MOLLIE",
    accountScopeId: "merchant_1",
    providerPaymentId: "tr_1",
    providerChargeId: null,
    status: "SUCCEEDED",
    amountMinor: 4900,
    currency: "EUR",
  },
})
assert.equal(succeeded.providerPaymentId, "tr_1")
assert.deepEqual(providerRenewalStatus("SUCCEEDED"), {
  operation: "SUCCEEDED",
  payment: "SUCCEEDED",
  retry: false,
})
assert.deepEqual(providerRenewalStatus("PROCESSING"), {
  operation: "OUTCOME_UNKNOWN",
  payment: "PROCESSING",
  retry: false,
})
assert.throws(
  () =>
    assertSavedMethodChargeResult({
      provider: "MOLLIE",
      accountScopeId: "merchant_1",
      amountMinor: 4900,
      currency: "eur",
      result: { ...succeeded, accountScopeId: "merchant_other" },
    }),
  /identity/
)

const snapshot = {
  provider: "STRIPE" as const,
  providerAccountId: "acct_old",
  activeRoutes: 3,
  inFlightOperations: 2,
  outcomeUnknownOperations: 1,
  currentScheduledAgreements: 4,
  providerManagedAgreements: 5,
  activeSavedMethods: 10,
  activeMandates: 8,
  affectedMemberships: 7,
  affectedVaultSubscriptions: 2,
}
const planned = buildProviderAccountTransitionPlan({ mode: "PLANNED_SWITCH", snapshot })
assert.equal(planned.actions.keepCredits, true)
assert.equal(planned.actions.copySavedPaymentMethods, false)
assert.equal(planned.actions.requireNewCustomerConsent, true)
assert.equal(
  planned.actions.providerManagedAgreements,
  "KEEP_ON_OLD_ACCOUNT_UNTIL_EXPLICIT_CANCELLATION"
)
assert.ok(planned.warnings.includes("UNKNOWN_OUTCOMES_REQUIRE_RECONCILIATION"))

const lost = buildProviderAccountTransitionPlan({ mode: "ACCOUNT_LOST", snapshot })
assert.equal(lost.actions.providerManagedAgreements, "MARK_BROKEN_AND_RECONCILE")
assert.ok(
  lost.warnings.includes("PROVIDER_SUBSCRIPTIONS_REQUIRE_EXTERNAL_RECONCILIATION")
)
assert.doesNotThrow(() =>
  assertProviderAccountTransitionConfirmation({
    mode: "PLANNED_SWITCH",
    confirmation: "STOP NEW PAYMENTS",
  })
)
assert.throws(
  () =>
    assertProviderAccountTransitionConfirmation({
      mode: "ACCOUNT_LOST",
      confirmation: "STOP NEW PAYMENTS",
    }),
  /MARK ACCOUNT LOST/
)

console.log("provider recurring billing and switch safety tests passed")


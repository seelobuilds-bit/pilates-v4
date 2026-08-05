import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  ProviderVaultPaymentMethodRecoveryError,
  exactVaultSetupAttemptForCompletion,
  vaultBundlePaymentRecoveryDecision,
  vaultPaymentRecoveryBoundary,
  vaultProviderPaymentRecoveryReplay,
  vaultProviderPaymentRecoverySetupClaimDecision,
} from "../../src/lib/payments/provider-vault-payment-method-recovery"
import {
  assertStoredPaymentAuthority,
  type StoredPaymentAuthority,
} from "../../src/lib/payments/stored-payment-authority"

const now = new Date("2026-08-04T12:00:00.000Z")
const periodStart = new Date("2026-08-01T00:00:00.000Z")
const periodEnd = new Date("2026-09-01T00:00:00.000Z")
const recoverable = {
  billingMode: "CURRENT_SCHEDULED" as const,
  externalSubscriptionId: null,
  agreementStatus: "PAUSED",
  agreementCancelAtPeriodEnd: false,
  agreementCanceledAt: null,
  agreementCurrentPeriodStart: periodStart,
  agreementCurrentPeriodEnd: periodEnd,
  agreementTransitionReason: "PROVIDER_ACCOUNT_SWITCH",
  subscriberStatus: "payment_method_required",
  subscriberCanceledAt: null,
  subscriberCurrentPeriodStart: periodStart,
  subscriberCurrentPeriodEnd: periodEnd,
  now,
}

assert.deepEqual(vaultPaymentRecoveryBoundary(recoverable), {
  eligible: true,
  effectiveAt: periodEnd,
})
assert.deepEqual(
  vaultPaymentRecoveryBoundary({
    ...recoverable,
    agreementStatus: "BROKEN",
    agreementTransitionReason: "PROVIDER_ACCOUNT_LOST",
    subscriberStatus: "broken",
  }),
  { eligible: true, effectiveAt: periodEnd },
  "exact account-loss lineage is recoverable only at the paid-period boundary"
)
assert.deepEqual(
  vaultPaymentRecoveryBoundary({
    ...recoverable,
    billingMode: "PROVIDER_MANAGED",
    externalSubscriptionId: "sub_old",
  }),
  { eligible: false, reason: "PROVIDER_MANAGED" },
  "provider-managed subscriptions remain pinned to reconciliation"
)
assert.deepEqual(
  vaultPaymentRecoveryBoundary({
    ...recoverable,
    agreementStatus: "BROKEN",
    agreementTransitionReason: null,
  }),
  { eligible: false, reason: "ACCOUNT_LOST_MARKER_REQUIRED" }
)
assert.deepEqual(
  vaultPaymentRecoveryBoundary({
    ...recoverable,
    agreementCurrentPeriodEnd: new Date("2026-09-02T00:00:00.000Z"),
  }),
  { eligible: false, reason: "PERIOD_IDENTITY_CHANGED" }
)
assert.deepEqual(
  vaultPaymentRecoveryBoundary({
    ...recoverable,
    subscriberCurrentPeriodEnd: now,
    agreementCurrentPeriodEnd: now,
  }),
  { eligible: false, reason: "PERIOD_ENDED" },
  "expired access is never silently restarted"
)

assert.equal(
  vaultProviderPaymentRecoveryReplay({
    operationStatus: "SUCCEEDED",
    providerResourceId: "seti_1",
    exactActiveAgreementExists: true,
  }),
  "COMPLETE"
)
assert.equal(
  vaultProviderPaymentRecoveryReplay({
    operationStatus: "SUCCEEDED",
    providerResourceId: "seti_1",
    exactActiveAgreementExists: false,
  }),
  "RESUME_CANONICAL_FINALIZATION"
)
assert.equal(
  vaultProviderPaymentRecoveryReplay({
    operationStatus: "OUTCOME_UNKNOWN",
    providerResourceId: "seti_1",
    exactActiveAgreementExists: false,
  }),
  "MANUAL_REVIEW"
)
assert.equal(
  vaultProviderPaymentRecoverySetupClaimDecision({
    status: "IN_PROGRESS",
    leaseExpiresAt: new Date("2026-08-04T12:01:00.000Z"),
    lastAttemptAt: now,
    now,
  }),
  "BLOCKED",
  "a live setup lease cannot be claimed twice"
)
assert.equal(
  vaultProviderPaymentRecoverySetupClaimDecision({
    status: "IN_PROGRESS",
    leaseExpiresAt: new Date("2026-08-04T11:59:59.000Z"),
    lastAttemptAt: now,
    now,
  }),
  "RECLAIM_EXPIRED",
  "a crashed non-charge setup becomes recoverable after its bounded lease"
)
assert.equal(
  vaultProviderPaymentRecoverySetupClaimDecision({
    status: "RESERVED",
    leaseExpiresAt: null,
    lastAttemptAt: null,
    now,
  }),
  "CLAIM"
)

const exactAttempt = {
  id: "attempt_2",
  attemptNumber: 2,
  status: "REQUIRES_ACTION",
  providerResourceId: "seti_1",
}
assert.equal(
  exactVaultSetupAttemptForCompletion({
    operationStatus: "REQUIRES_ACTION",
    providerSetupId: "seti_1",
    attempts: [exactAttempt],
  }),
  exactAttempt
)
assert.throws(
  () =>
    exactVaultSetupAttemptForCompletion({
      operationStatus: "REQUIRES_ACTION",
      providerSetupId: "seti_1",
      attempts: [
        { ...exactAttempt, providerResourceId: "seti_other" },
        exactAttempt,
      ],
    }),
  ProviderVaultPaymentMethodRecoveryError,
  "an older matching attempt cannot override the latest in-flight attempt"
)

const setupAuthority: StoredPaymentAuthority = {
  provider: "STRIPE",
  providerAccountId: "account_new",
  providerAccountScopeId: "acct_new",
  studioId: "studio_1",
  clientId: "client_1",
  providerCustomerRefId: "customer_ref_1",
  externalProviderCustomerId: "cus_new",
  providerPaymentMethodRefId: "method_ref_1",
  externalProviderPaymentMethodId: "pm_new",
  mandateId: "mandate_new",
  mandateStatus: "ACTIVE",
  mandateUsage: "RECURRING",
  consentVersion: 1,
  termsTextHash: "a".repeat(64),
  consentedAt: now,
  expiresAt: null,
  initialPaymentId: null,
  initialPaymentStatus: null,
  initialProviderTransactionId: null,
  setupPaymentOperationId: "operation_1",
  setupOperation: {
    id: "operation_1",
    type: "SETUP_PAYMENT_METHOD",
    status: "SUCCEEDED",
    studioId: "studio_1",
    providerAccountId: "account_new",
    providerResourceId: "seti_1",
    credentialProviderAccountId: "account_new",
    requestMetadata: {
      purpose: "VAULT_PAYMENT_METHOD_REPLACEMENT",
      studioId: "studio_1",
      clientId: "client_1",
      providerAccountId: "account_new",
      externalCustomerId: "cus_new",
      usage: "RECURRING",
      consentVersion: 1,
      consentTextHash: "a".repeat(64),
    },
    responseMetadata: {
      canonicalReadVerified: true,
      provider: "STRIPE",
      accountScopeId: "acct_new",
      providerSetupId: "seti_1",
      providerCustomerId: "cus_new",
      providerPaymentMethodId: "pm_new",
      usage: "RECURRING",
      methodStatus: "ACTIVE",
      methodReusable: true,
      consentVersion: 1,
      consentTextHash: "a".repeat(64),
    },
  },
  paymentMethodStatus: "ACTIVE",
  paymentMethodReusable: true,
}
assert.equal(
  assertStoredPaymentAuthority({
    authority: setupAuthority,
    expectedProvider: "STRIPE",
    expectedProviderAccountId: "account_new",
    expectedClientId: "client_1",
    requiredUsage: "RECURRING",
    now,
  }),
  setupAuthority,
  "a canonically verified Vault setup is valid authority without an immediate charge"
)

assert.deepEqual(vaultBundlePaymentRecoveryDecision(), {
  eligible: false,
  reason: "BUNDLE_RECOVERY_UNSUPPORTED",
  message:
    "Vault bundle billing cannot be moved automatically yet. Billing stays stopped until the studio reconciles the old processor and creates a verified replacement subscription.",
})

const root = process.cwd()
const recovery = readFileSync(
  join(root, "src/lib/payments/provider-vault-payment-method-recovery.ts"),
  "utf8"
)
const api = readFileSync(
  join(
    root,
    "src/app/api/booking/[subdomain]/vault/provider-payment-method/route.ts"
  ),
  "utf8"
)
const transitions = readFileSync(
  join(root, "src/lib/payments/provider-vault-subscription-transitions.ts"),
  "utf8"
)
const accountPage = readFileSync(
  join(root, "src/app/(booking)/[subdomain]/account/page.tsx"),
  "utf8"
)
const subscriptionsApi = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/my-subscriptions/route.ts"),
  "utf8"
)
const accountSwitch = readFileSync(
  join(root, "src/lib/payments/provider-switch-operation-service.ts"),
  "utf8"
)
const recurringAgreement = readFileSync(
  join(root, "src/lib/payments/provider-recurring-billing-service.ts"),
  "utf8"
)

assert.match(recovery, /purpose: "SAVED_METHOD_SETUP"/)
assert.match(recovery, /purpose: "OFF_SESSION"/)
assert.match(
  recovery,
  /setupRoute\.providerAccountId !== offSessionRoute\.providerAccountId/,
  "setup and future renewal must resolve to the same fresh account"
)
assert.match(recovery, /assertNoOldAgreementWrites\(db/)
assert.match(recovery, /assertNoOldAgreementWrites\(tx/)
assert.match(
  recovery,
  /UNSETTLED_OPERATION_STATUSES[\s\S]*OUTCOME_UNKNOWN/,
  "unknown and in-flight old-authority writes block replacement"
)
assert.match(recovery, /parseProviderVaultRenewalPlan/)
assert.match(recovery, /VAULT_PAYMENT_METHOD_SETUP_LEASE_MS/)
assert.match(recovery, /SETUP_LEASE_EXPIRED_RECLAIMED/)
assert.match(recovery, /status: current\.status[\s\S]*leaseOwner: current\.leaseOwner[\s\S]*leaseExpiresAt: current\.leaseExpiresAt/)
assert.match(recovery, /idempotencyKey: setupClaim\.idempotencyKey/)
assert.match(recovery, /status: "IN_PROGRESS"[\s\S]*leaseOwner: setupClaim\.leaseOwner/)
assert.match(recovery, /SETUP_IDEMPOTENCY_IDENTITY_CHANGED/)
assert.match(
  recovery,
  /supersedeStoredMandateOnlyWhenUnshared/,
  "Vault recovery must preserve an old mandate used by another subscription"
)
assert.doesNotMatch(
  recovery,
  /\.chargeSavedPaymentMethod\s*\(/,
  "payment-method recovery must never charge"
)
assert.match(recovery, /providerPaymentMethodAuthorityLockKey/)
assert.match(recovery, /VaultSubscriber[\s\S]*FOR UPDATE/)
assert.match(recovery, /ProviderBillingAgreement[\s\S]*FOR UPDATE/)
assert.match(
  recovery,
  /credentialVersions:[\s\S]*authScheme: true[\s\S]*status: true[\s\S]*validFrom: true[\s\S]*expiresAt: true[\s\S]*revokedAt: true/,
  "Vault recovery must load the replacement credential scheme and liveness fields"
)
assert.match(
  recovery,
  /paymentProviderAccountHasUsableCredential\(account, input\.now\)[\s\S]*credential\.id === operation\.credentialVersionId/,
  "Vault recovery must require both provider-supported scheme and the exact setup credential"
)
assert.match(
  recovery,
  /status: "SUPERSEDED"[\s\S]*effectiveUntil: boundary\.effectiveAt[\s\S]*status: "ACTIVE"[\s\S]*effectiveFrom: boundary\.effectiveAt/,
  "old and replacement authority switch at one exact boundary"
)
assert.match(recovery, /paidAccessPreserved: true/)
const subscriberActivation = recovery.slice(
  recovery.indexOf("const activated = await tx.vaultSubscriber.updateMany"),
  recovery.indexOf("if (activated.count", recovery.indexOf("const activated"))
)
const subscriberActivationData = subscriberActivation.slice(
  subscriberActivation.indexOf("data:")
)
assert.doesNotMatch(
  subscriberActivationData,
  /currentPeriod(Start|End):/,
  "replacement activation must not rewrite paid access dates"
)
assert.match(recovery, /PROVIDER_MANAGED_REQUIRES_RECONCILIATION/)
assert.match(api, /verifyClientTokenFromRequest/)
assert.match(api, /vaultSubscriberId/)
assert.doesNotMatch(api, /vaultBundleSubscriptionId/)
assert.match(transitions, /setupPaymentOperation:/)
assert.match(transitions, /setupPaymentOperationId: mandate\.setupPaymentOperationId/)
assert.doesNotMatch(
  transitions,
  /if \(!mandate \|\| !mandate\.initialPayment\) return false/,
  "resume accepts exact setup-only authority"
)
assert.match(subscriptionsApi, /visibleVaultSubscriptionsWhere\(\)/)
assert.match(subscriptionsApi, /providerPaymentRecovery/)
assert.match(subscriptionsApi, /bundleSubscriptionsWithRecovery/)
assert.match(accountPage, /managedVaultSubscriptions/)
assert.match(accountPage, /payment_method_required/)
assert.match(accountPage, /"broken"/)
assert.match(accountPage, /PROVIDER_RECURRING_CONSENT_TEXT/)
assert.match(
  accountPage,
  /\/vault\/provider-payment-method/,
  "customer UI must call the Vault recovery endpoint"
)
assert.match(accountPage, /vaultSubscriberId: subscription\.id/)
const bundleUi = accountPage.slice(
  accountPage.indexOf("managedBundleSubscriptions.length"),
  accountPage.indexOf("{/* Available Plans */}")
)
assert.match(bundleUi, /Studio Review Required/)
assert.doesNotMatch(bundleUi, /beginVaultPaymentMethodUpdate/)
assert.match(accountSwitch, /VAULT_BUNDLE_MANUAL_MIGRATION_REQUIRED/)
assert.match(accountSwitch, /UNSUPPORTED_VAULT_BUNDLE_SWITCH/)
assert.match(
  accountSwitch,
  /scheduledVaultBundleIds[\s\S]*status: "manual_review"/,
  "ACCOUNT_LOST bundle parents must remain stopped for owner review"
)
assert.match(accountSwitch, /bundleRecoveryDisposition/)
assert.match(
  recurringAgreement,
  /Number\(Boolean\(clientBookingPlanId\)\) \+ Number\(Boolean\(vaultSubscriberId\)\) !==[\s\S]*exactly one supported parent/,
  "canonical provider-neutral creation must keep Vault bundles unsupported"
)

console.log("provider Vault payment-method recovery logic tests passed")

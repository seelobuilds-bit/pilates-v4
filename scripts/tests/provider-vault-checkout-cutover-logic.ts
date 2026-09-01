import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildProviderVaultRetryPlan,
  hashProviderVaultRenewalPlan,
  parseProviderVaultRenewalPlan,
  vaultRenewalPeriodEnd,
} from "../../src/lib/payments/provider-vault-recurring-billing-service"
import {
  buildProviderVaultCoursePlan,
  buildProviderVaultSubscriptionPlan,
  hashProviderVaultSettlementPlan,
  parseProviderVaultSettlementPlan,
} from "../../src/lib/payments/provider-vault-checkout"
import {
  planProviderNeutralMembershipFailure,
  providerRenewalStatus,
} from "../../src/lib/payments/provider-recurring-billing-safety"
import { lostProviderAccountRenewalAction } from "../../src/lib/payments/stored-payment-authority"

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

const initialPeriodStart = new Date("2026-08-01T10:00:00.000Z")
const initialPeriodEnd = vaultRenewalPeriodEnd(initialPeriodStart, "monthly")
assert.equal(initialPeriodEnd.toISOString(), "2026-09-01T10:00:00.000Z")

const initialRenewal = parseProviderVaultRenewalPlan({
  version: 1,
  kind: "provider_vault_renewal",
  studioId: "studio_1",
  clientId: "client_1",
  vaultSubscriberId: "subscriber_1",
  providerBillingAgreementId: "agreement_1",
  providerAccountId: "account_1",
  vaultPlanId: "vault_plan_1",
  interval: "monthly",
  amountMinor: 3500,
  currency: "EUR",
  periodStart: initialPeriodStart.toISOString(),
  periodEnd: initialPeriodEnd.toISOString(),
  attemptNumber: 1,
  scheduledFor: initialPeriodStart.toISOString(),
  originalFailureAt: null,
})
assert.equal(initialRenewal.currency, "eur")
assert.match(hashProviderVaultRenewalPlan(initialRenewal), /^[a-f0-9]{64}$/)
assert.deepEqual(
  parseProviderVaultRenewalPlan(JSON.parse(JSON.stringify(initialRenewal))),
  initialRenewal
)
assert.throws(
  () =>
    parseProviderVaultRenewalPlan({
      ...initialRenewal,
      periodEnd: "2026-09-02T10:00:00.000Z",
    }),
  /period or retry lineage/
)
assert.throws(
  () => parseProviderVaultRenewalPlan({ ...initialRenewal, surprise: true }),
  /shape is invalid/
)

// Failure -> day-3 retry -> day-5 retry -> success. Every attempt keeps the
// same paid period and gets a distinct immutable attempt number.
const firstFailureAt = new Date("2026-08-01T10:05:00.000Z")
const firstFailure = planProviderNeutralMembershipFailure({
  attemptNumber: 1,
  originalFailureAt: firstFailureAt,
  failureCode: "insufficient_funds",
})
assert.equal(firstFailure.action.decision, "RETRY_SCHEDULED")
const retryTwo = buildProviderVaultRetryPlan({
  previous: initialRenewal,
  scheduledFor: firstFailure.action.nextRetryAt as Date,
  originalFailureAt: firstFailureAt,
})
assert.equal(retryTwo.attemptNumber, 2)
assert.equal(retryTwo.scheduledFor, "2026-08-04T10:05:00.000Z")
assert.equal(retryTwo.originalFailureAt, firstFailureAt.toISOString())
assert.equal(retryTwo.periodStart, initialRenewal.periodStart)
assert.equal(retryTwo.periodEnd, initialRenewal.periodEnd)

const secondFailure = planProviderNeutralMembershipFailure({
  attemptNumber: retryTwo.attemptNumber,
  originalFailureAt: firstFailureAt,
  failureCode: "insufficient_funds",
})
const retryThree = buildProviderVaultRetryPlan({
  previous: retryTwo,
  scheduledFor: secondFailure.action.nextRetryAt as Date,
  originalFailureAt: firstFailureAt,
})
assert.equal(retryThree.attemptNumber, 3)
assert.equal(retryThree.scheduledFor, "2026-08-06T10:05:00.000Z")
assert.deepEqual(providerRenewalStatus("SUCCEEDED"), {
  operation: "SUCCEEDED",
  payment: "SUCCEEDED",
  retry: false,
})
assert.equal(
  lostProviderAccountRenewalAction({
    accountStatus: "REVOKED",
    credentialStatus: "ACTIVE",
    agreementStatus: "ACTIVE",
  }),
  "PAUSE_AND_COLLECT_NEW_MANDATE",
  "a lost studio account must never fall through to a different processor"
)
const finalAttempt = parseProviderVaultRenewalPlan({
  ...retryThree,
  attemptNumber: 4,
  scheduledFor: "2026-08-08T10:05:00.000Z",
})
assert.throws(
  () =>
    buildProviderVaultRetryPlan({
      previous: finalAttempt,
      scheduledFor: new Date("2026-08-09T10:05:00.000Z"),
      originalFailureAt: firstFailureAt,
    }),
  /exhausted or invalid/
)

const coursePlan = buildProviderVaultCoursePlan({
  purchaseAttemptId: "purchase_attempt_123456",
  studioId: "studio_1",
  clientId: "client_1",
  currency: "EUR",
  paymentAmountMinor: 1299,
  courseId: "course_1",
  courseTitle: "Safe Pilates",
  accessType: "LIFETIME",
  accessDays: null,
  affiliateLinkId: null,
})
assert.deepEqual(
  parseProviderVaultSettlementPlan(JSON.parse(JSON.stringify(coursePlan))),
  coursePlan
)
assert.match(hashProviderVaultSettlementPlan(coursePlan), /^[a-f0-9]{64}$/)

const subscriptionPlan = buildProviderVaultSubscriptionPlan({
  purchaseAttemptId: "subscription_attempt_123456",
  studioId: "studio_1",
  clientId: "client_1",
  currency: "EUR",
  paymentAmountMinor: 3500,
  planId: "vault_plan_1",
  planName: "At Home",
  interval: "monthly",
  recurringConsentVersion: 1,
  recurringConsentTermsTextHash: "a".repeat(64),
})
assert.equal(subscriptionPlan.kind, "provider_vault_subscription")

const checkoutRoute = read(
  "src/app/api/booking/[subdomain]/vault/checkout/route.ts"
)
const recurringCheckout = read(
  "src/lib/payments/provider-recurring-checkout.ts"
)
assert.match(checkoutRoute, /verifyClientTokenFromRequest/)
assert.match(checkoutRoute, /locationId: null/)
assert.match(checkoutRoute, /requiredPurpose: "ON_SESSION"/)
assert.match(recurringCheckout, /purpose: "OFF_SESSION"/)
assert.match(
  recurringCheckout,
  /renewalRoute\.providerAccountId !== route\.providerAccountId/
)
assert.match(checkoutRoute, /prepareProviderRecurringCheckoutCustomer/)
assert.match(
  checkoutRoute,
  /expectedProviderAccountId: recurring\.route\.providerAccountId/
)
assert.match(checkoutRoute, /savePaymentMethod: recurring\.checkoutCanSavePaymentMethod/)
assert.match(
  checkoutRoute,
  /storedCredentialUsage: recurring\.checkoutCanSavePaymentMethod[\s\S]*"RECURRING"/
)
assert.match(checkoutRoute, /requiresPostPaymentSetup/)
assert.match(checkoutRoute, /createProviderRecurringConsentEvidence/)
assert.match(checkoutRoute, /checkoutMode: "LEGACY_STRIPE"/)
assert.match(checkoutRoute, /VAULT_COURSE_PROVIDER_ROUTE_REQUIRED/)

const finalizer = read("src/lib/payments/provider-vault-checkout.ts")
assert.match(
  finalizer,
  /currentVaultSubscriptionAccessWhere\(now\)[\s\S]*status: "pending_payment"[\s\S]*providerBillingAgreements/,
  "paid-through Vault access in a billing-problem state must block a second full-price subscription checkout"
)
assert.match(
  finalizer,
  /loaded\.status !== "SUCCEEDED"[\s\S]*payment\.status !== "SUCCEEDED"/
)
assert.match(finalizer, /loaded\.providerResourceId !== payment\.providerTransactionId/)
assert.match(finalizer, /listPaymentMethods/)
assert.match(finalizer, /recordVerifiedStoredPaymentAuthority/)
assert.match(finalizer, /status: "pending_payment"/)
assert.match(finalizer, /createVerifiedProviderBillingAgreement/)
assert.match(finalizer, /SUBSCRIPTION_PAYMENT_METHOD_REQUIRED/)
assert.match(finalizer, /provider_initial_vault_setup_pending/)
assert.match(finalizer, /agreement\.status !== "ACTIVE"/)
const subscriptionFinalizer = finalizer.slice(
  finalizer.indexOf("async function finalizeGenericVaultSubscription")
)
assert.ok(
  subscriptionFinalizer.indexOf('status: "pending_payment"') <
    subscriptionFinalizer.indexOf("createVerifiedProviderBillingAgreement") &&
    subscriptionFinalizer.indexOf("createVerifiedProviderBillingAgreement") <
      subscriptionFinalizer.lastIndexOf('status: "active"'),
  "Vault access must remain pending until the Payment-backed agreement is active"
)

const confirmRoute = read(
  "src/app/api/booking/[subdomain]/vault/checkout/confirm/route.ts"
)
assert.match(confirmRoute, /getProviderCheckoutRefreshService\(\)\.refresh/)
assert.match(confirmRoute, /state\.status === "OUTCOME_UNKNOWN"/)
assert.match(confirmRoute, /finalizeGenericVaultCheckout/)

const recurringCharge = read(
  "src/lib/payments/provider-recurring-charge-service.ts"
)
assert.match(recurringCharge, /billingMode: "CURRENT_SCHEDULED"/)
assert.match(recurringCharge, /cancelAtPeriodEnd: false/)
assert.match(recurringCharge, /assertStoredPaymentAuthority/)
assert.match(recurringCharge, /requiredUsage: "RECURRING"/)
assert.match(recurringCharge, /route\.providerAccountId !== exact\.account\.id/)
assert.match(
  recurringCharge,
  /account\.status !== "ACTIVE"[\s\S]*!account\.acceptsNewPayments/
)
assert.match(recurringCharge, /RECURRING_ROUTE_CHANGED/)
assert.match(recurringCharge, /reserveProviderPaymentOperation/)
assert.ok(
  recurringCharge.indexOf("reserveProviderPaymentOperation") <
    recurringCharge.indexOf("chargeSavedPaymentMethod!"),
  "Payment and PaymentOperation must exist before the provider write"
)
assert.match(recurringCharge, /retrievePayment!/)
assert.match(recurringCharge, /PROVIDER_WRITE_OUTCOME_UNKNOWN/)
assert.doesNotMatch(
  recurringCharge.slice(recurringCharge.indexOf("PROVIDER_WRITE_OUTCOME_UNKNOWN")),
  /status: "RETRYABLE_FAILED"/
)

const recurringVault = read(
  "src/lib/payments/provider-vault-recurring-billing-service.ts"
)
assert.match(recurringVault, /`attempt-\$\{plan\.attemptNumber\}`/)
assert.match(recurringVault, /planProviderNeutralMembershipFailure/)
assert.match(recurringVault, /MEMBERSHIP_RETRY_WINDOW_HOURS/)
assert.match(recurringVault, /nextRetryAt: failure\.action\.nextRetryAt/)
assert.match(recurringVault, /settleSucceededProviderVaultRenewal/)
assert.match(recurringVault, /SELECT id FROM "Payment"[\s\S]*FOR UPDATE/)
assert.match(recurringVault, /currentPeriodEnd: periodStart/)
assert.match(recurringVault, /kind: "ALREADY_SETTLED"/)
assert.match(recurringVault, /status: "OUTCOME_UNKNOWN"[\s\S]*pauseVaultAgreement/)
assert.match(recurringVault, /PROVIDER_UNAVAILABLE_BEFORE_WRITE/)
assert.match(
  recurringVault,
  /const existingMetadata = jsonRecord\(agreement\.metadata\)[\s\S]*\.\.\.existingMetadata/,
  "Vault recovery pauses must preserve existing agreement metadata"
)
assert.match(
  recurringVault,
  /error instanceof ProviderRecurringChargeError[\s\S]*pauseVaultAgreement/
)

const refundSafety = read("src/lib/vault-subscription-safety.ts")
assert.match(refundSafety, /parseProviderVaultRenewalPlan/)
assert.match(refundSafety, /currentPeriodStart: periodStart/)
assert.match(refundSafety, /currentPeriodEnd: periodEnd/)
assert.match(refundSafety, /status: "refunded"/)
assert.match(refundSafety, /vault_course_payment:/)

const workerRoute = read("src/app/api/internal/automations/run/route.ts")
assert.match(workerRoute, /processDueProviderNeutralVaultRebilling/)
assert.match(
  workerRoute,
  /allocateRecurringBillingProviderCallBudget[\s\S]*maxProviderCallsPerRun:[\s\S]*allocations\s*\.PROVIDER_NEUTRAL_VAULT[\s\S]*providerNeutralVaultRebilling\?\.providerCallsStarted/
)

const legacyCreate = read(
  "src/app/api/booking/[subdomain]/create-subscription-intent/route.ts"
)
const legacyConfirm = read(
  "src/app/api/booking/[subdomain]/confirm-subscription/route.ts"
)
assert.match(legacyCreate, /PROVIDER_CHECKOUT_REQUIRED/)
assert.match(legacyConfirm, /PROVIDER_CHECKOUT_CONFIRMATION_REQUIRED/)

const accountPage = read("src/app/(booking)/[subdomain]/account/page.tsx")
const coursePage = read("src/app/(booking)/[subdomain]/vault/[slug]/page.tsx")
for (const source of [accountPage, coursePage]) {
  assert.match(source, /localStorage/)
  assert.match(source, /HOSTED_REDIRECT/)
  assert.match(source, /https:/)
}
assert.match(accountPage, /PROVIDER_RECURRING_CONSENT_TEXT/)
assert.match(accountPage, /Future payments are included/)
assert.match(accountPage, /Authorise and Continue Securely/)
assert.doesNotMatch(accountPage, /const \[recurringConsentAccepted,/)
assert.match(accountPage, /vault\/checkout\/confirm/)
assert.match(
  accountPage,
  /vaultCheckoutRequestVersionRef[\s\S]*requestIsCurrent[\s\S]*if \(!requestIsCurrent\(\)\) \{[\s\S]*abandonProviderCheckout/,
  "closing a Vault plan checkout while it initializes must invalidate and abandon the stale provider response"
)
assert.match(coursePage, /vault\/checkout\/confirm/)

console.log("provider Vault checkout and renewal cutover logic passed")

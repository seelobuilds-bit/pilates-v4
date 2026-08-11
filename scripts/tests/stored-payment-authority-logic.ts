import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  StoredPaymentAuthorityError,
  assertSavedMethodBelongsToCustomer,
  assertStoredPaymentAuthority,
  lostProviderAccountRenewalAction,
  savedPaymentMethodPortability,
  type StoredPaymentAuthority,
} from "../../src/lib/payments/stored-payment-authority"

const now = new Date("2026-08-04T12:00:00.000Z")
const authority: StoredPaymentAuthority = {
  provider: "STRIPE",
  providerAccountId: "account_1",
  clientId: "client_1",
  providerCustomerRefId: "customer_ref_1",
  providerPaymentMethodRefId: "method_ref_1",
  mandateId: "mandate_1",
  mandateStatus: "ACTIVE",
  mandateUsage: "RECURRING",
  consentVersion: 1,
  termsTextHash: "a".repeat(64),
  consentedAt: new Date("2026-08-01T12:00:00.000Z"),
  expiresAt: null,
  initialPaymentId: "payment_1",
  initialPaymentStatus: "SUCCEEDED",
  initialProviderTransactionId: "pi_1",
  paymentMethodStatus: "ACTIVE",
  paymentMethodReusable: true,
}
assert.equal(assertStoredPaymentAuthority({
  authority,
  expectedProvider: "STRIPE",
  expectedProviderAccountId: "account_1",
  expectedClientId: "client_1",
  requiredUsage: "RECURRING",
  now,
}), authority)
assert.throws(() => assertStoredPaymentAuthority({
  authority: { ...authority, initialPaymentId: null },
  expectedProvider: "STRIPE",
  expectedProviderAccountId: "account_1",
  expectedClientId: "client_1",
  requiredUsage: "RECURRING",
  now,
}), StoredPaymentAuthorityError)
assert.throws(() => assertStoredPaymentAuthority({
  authority: { ...authority, initialPaymentStatus: "PROCESSING" },
  expectedProvider: "STRIPE",
  expectedProviderAccountId: "account_1",
  expectedClientId: "client_1",
  requiredUsage: "RECURRING",
  now,
}), /not verified/)

const setupAuthority: StoredPaymentAuthority = {
  ...authority,
  providerAccountScopeId: "acct_studio_1",
  studioId: "studio_1",
  externalProviderCustomerId: "cus_setup_1",
  externalProviderPaymentMethodId: "pm_setup_1",
  initialPaymentId: null,
  initialPaymentStatus: null,
  initialProviderTransactionId: null,
  setupPaymentOperationId: "setup_operation_1",
  setupOperation: {
    id: "setup_operation_1",
    type: "SETUP_PAYMENT_METHOD",
    status: "SUCCEEDED",
    studioId: "studio_1",
    providerAccountId: "account_1",
    providerResourceId: "seti_1",
    credentialProviderAccountId: "account_1",
    requestMetadata: {
      purpose: "PLAN_PAYMENT_METHOD_REPLACEMENT",
      studioId: "studio_1",
      clientId: "client_1",
      providerAccountId: "account_1",
      externalCustomerId: "cus_setup_1",
      usage: "RECURRING",
      consentVersion: 1,
      consentTextHash: "a".repeat(64),
    },
    responseMetadata: {
      canonicalReadVerified: true,
      provider: "STRIPE",
      accountScopeId: "acct_studio_1",
      providerSetupId: "seti_1",
      providerCustomerId: "cus_setup_1",
      providerPaymentMethodId: "pm_setup_1",
      usage: "RECURRING",
      methodStatus: "ACTIVE",
      methodReusable: true,
      consentVersion: 1,
      consentTextHash: "a".repeat(64),
    },
  },
}
assert.equal(assertStoredPaymentAuthority({
  authority: setupAuthority,
  expectedProvider: "STRIPE",
  expectedProviderAccountId: "account_1",
  expectedClientId: "client_1",
  requiredUsage: "RECURRING",
  now,
}), setupAuthority)
assert.throws(() => assertStoredPaymentAuthority({
  authority: {
    ...setupAuthority,
    setupOperation: {
      ...setupAuthority.setupOperation!,
      responseMetadata: {
        ...(setupAuthority.setupOperation!.responseMetadata as Record<string, unknown>),
        canonicalReadVerified: false,
      },
    },
  },
  expectedProvider: "STRIPE",
  expectedProviderAccountId: "account_1",
  expectedClientId: "client_1",
  requiredUsage: "RECURRING",
  now,
}), /canonical authority/)
assert.throws(() => assertStoredPaymentAuthority({
  authority: {
    ...setupAuthority,
    setupOperation: {
      ...setupAuthority.setupOperation!,
      providerAccountId: "account_other",
    },
  },
  expectedProvider: "STRIPE",
  expectedProviderAccountId: "account_1",
  expectedClientId: "client_1",
  requiredUsage: "RECURRING",
  now,
}), /canonical authority/)
assert.throws(() => assertStoredPaymentAuthority({
  authority: {
    ...setupAuthority,
    setupOperation: {
      ...setupAuthority.setupOperation!,
      status: "REQUIRES_ACTION",
    },
  },
  expectedProvider: "STRIPE",
  expectedProviderAccountId: "account_1",
  expectedClientId: "client_1",
  requiredUsage: "RECURRING",
  now,
}), /canonical authority/)

assert.doesNotThrow(() => assertSavedMethodBelongsToCustomer({
  methodAccountId: "account_1",
  customerAccountId: "account_1",
  methodClientId: "client_1",
  customerClientId: "client_1",
  methodExternalCustomerId: "cus_1",
  customerExternalId: "cus_1",
}))
assert.throws(() => assertSavedMethodBelongsToCustomer({
  methodAccountId: "account_2",
  customerAccountId: "account_1",
  methodClientId: "client_1",
  customerClientId: "client_1",
  methodExternalCustomerId: "cus_1",
  customerExternalId: "cus_1",
}), StoredPaymentAuthorityError)

assert.deepEqual(savedPaymentMethodPortability({
  fromProvider: "STRIPE",
  fromAccountId: "account_1",
  toProvider: "MOLLIE",
  toAccountId: "account_2",
  providerApprovedVaultMigration: false,
}), {
  reusableWithoutNewConsent: false,
  migrationMayBeCoordinated: false,
  customerMustReenterPaymentMethod: true,
})
assert.equal(lostProviderAccountRenewalAction({
  accountStatus: "REVOKED",
  credentialStatus: "ACTIVE",
  agreementStatus: "ACTIVE",
}), "PAUSE_AND_COLLECT_NEW_MANDATE")

const recurringSource = readFileSync(
  join(
    process.cwd(),
    "src/lib/payments/provider-recurring-billing-service.ts"
  ),
  "utf8"
)
const authorityStart = recurringSource.indexOf(
  "export async function recordVerifiedStoredPaymentAuthority"
)
const authorityEnd = recurringSource.indexOf(
  "type VerifiedProviderBillingAgreementParent",
  authorityStart
)
assert.ok(authorityStart >= 0 && authorityEnd > authorityStart)
const authorityWriter = recurringSource.slice(authorityStart, authorityEnd)
assert.match(
  authorityWriter,
  /providerPaymentMethodAuthorityLockKey[\s\S]*pg_advisory_xact_lock\(hashtextextended/
)
assert.match(
  authorityWriter,
  /PaymentProviderAccount[\s\S]*FOR UPDATE[\s\S]*status: "ACTIVE"[\s\S]*acceptsNewPayments: true/
)
assert.match(authorityWriter, /credentialVersions:[\s\S]*status: "ACTIVE"/)
assert.match(
  authorityWriter,
  /SAVED_PAYMENT_METHODS[\s\S]*OFF_SESSION_PAYMENTS/
)
assert.match(
  authorityWriter,
  /Payment" WHERE id[\s\S]*FOR UPDATE[\s\S]*paymentOperations:[\s\S]*status: "SUCCEEDED"/
)
assert.match(
  authorityWriter,
  /ProviderPaymentMethod[\s\S]*FOR UPDATE[\s\S]*existingMethod\.status !== "ACTIVE"[\s\S]*existingMethod\.revokedAt !== null[\s\S]*existingMethod\.deletedAt !== null/
)
assert.match(
  authorityWriter,
  /StoredPaymentMandate[\s\S]*FOR UPDATE[\s\S]*existingMandate\.status !== "ACTIVE"[\s\S]*existingMandate\.revokedAt !== null[\s\S]*existingMandate\.supersededById !== null/
)
assert.doesNotMatch(authorityWriter, /providerPaymentMethod\.upsert/)
assert.doesNotMatch(authorityWriter, /storedPaymentMandate\.upsert/)
assert.match(
  authorityWriter,
  /providerWebhookEvent\.findMany[\s\S]*providerPaymentMethodWebhookInvalidatesAuthority[\s\S]*PROVIDER_PAYMENT_METHOD_AUTHORITY_INVALIDATED/
)

console.log("stored payment authority logic passed")

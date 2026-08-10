import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const read = (path: string) =>
  readFileSync(join(process.cwd(), path), "utf8")

const boundary = read(
  "src/lib/payments/provider-charge-authority-boundary.ts"
)
const operationService = read(
  "src/lib/payments/payment-operation-service.ts"
)
const recurring = read(
  "src/lib/payments/provider-recurring-charge-service.ts"
)
const savedMethod = read(
  "src/lib/payments/provider-saved-method-charge-service.ts"
)
const webhook = read("src/lib/payments/provider-webhook-worker.ts")

const advisoryLock = boundary.indexOf(
  "pg_advisory_xact_lock(hashtextextended"
)
const operationReread = boundary.indexOf(
  "const operation = await tx.paymentOperation.findUnique"
)
assert.ok(advisoryLock >= 0 && operationReread > advisoryLock)
assert.match(boundary, /providerPaymentMethodAuthorityLockKey\(\{/)
assert.match(
  boundary,
  /pg_advisory_xact_lock[\s\S]*lockAuthorityRows\(tx, input\)[\s\S]*const now = requestedNow \|\| new Date\(\)/,
  "the authority clock must be observed only after all write-boundary locks are held"
)

for (const table of [
  "PaymentOperation",
  "Payment",
  "PaymentProviderAccount",
  "PaymentProviderCredentialVersion",
  "ProviderCustomer",
  "ProviderPaymentMethod",
  "StoredPaymentMandate",
  "ProviderBillingAgreement",
  "ClientBookingPlan",
  "VaultSubscriber",
  "VaultBundleSubscription",
]) {
  assert.match(
    boundary,
    new RegExp(`FROM \\"${table}\\"[\\s\\S]{0,180}FOR UPDATE`),
    `${table} must be locked at the saved-method provider-write boundary`
  )
}
assert.match(
  boundary,
  /resolveSingleProviderBillingAuthority\(agreements\)[\s\S]*authority\.kind !== "EXACT"/
)
assert.match(
  boundary,
  /agreement\.status !== "ACTIVE"[\s\S]*agreement\.cancelAtPeriodEnd[\s\S]*agreement\.canceledAt !== null/
)
assert.match(
  boundary,
  /customer\.status !== "ACTIVE"[\s\S]*method\.status !== "ACTIVE"[\s\S]*!method\.reusable[\s\S]*method\.revokedAt !== null[\s\S]*method\.deletedAt !== null/
)
assert.match(
  boundary,
  /mandate\.status !== "ACTIVE"[\s\S]*mandate\.revokedAt !== null[\s\S]*mandate\.supersededById !== null/
)
assert.match(
  boundary,
  /initialPayment\.refunds\.length > 0[\s\S]*setupPaymentOperation\.credentialVersionId/
)

const claimGuard = operationService.indexOf(
  "const claimGuard = input.beforeClaim"
)
const inProgressWrite = operationService.indexOf(
  'status: "IN_PROGRESS"',
  claimGuard
)
assert.ok(claimGuard >= 0 && inProgressWrite > claimGuard)
assert.match(
  operationService.slice(claimGuard, inProgressWrite),
  /if \(!claimGuard\.claim\)[\s\S]*status: "CANCELED"[\s\S]*status: "FAILED"/
)

for (const [label, source] of [
  ["recurring", recurring],
  ["manual", savedMethod],
] as const) {
  const claim = source.indexOf("claimProviderPaymentOperation({")
  const providerWrite = source.indexOf(
    ".chargeSavedPaymentMethod!(",
    claim
  )
  assert.ok(claim >= 0 && providerWrite > claim, `${label} claim must precede provider write`)
  const guardedClaim = source.slice(claim, providerWrite)
  assert.match(guardedClaim, /beforeClaim: async/)
  assert.match(
    guardedClaim,
    /lockAndValidateProviderChargeAuthority\(tx, \{/
  )
  assert.match(guardedClaim, /if \(!claimed\)/)
  assert.match(guardedClaim, /if \(!chargeBoundary\)/)
}

assert.match(
  recurring,
  /lockAndValidateProviderChargeAuthority[\s\S]*input\.beforeOperationClaim[\s\S]*chargeBoundaryCapture\.current = decision\.boundary/,
  "generic recurring authority must be verified before any caller-specific renewal claim"
)
assert.match(
  recurring,
  /customerId: chargeBoundary\.externalCustomerId[\s\S]*paymentMethodId: chargeBoundary\.externalPaymentMethodId[\s\S]*chargeBoundary\.externalMandateId/
)
assert.match(
  savedMethod,
  /customerId: chargeBoundary\.externalCustomerId[\s\S]*paymentMethodId: chargeBoundary\.externalPaymentMethodId[\s\S]*chargeBoundary\.externalMandateId/
)
assert.match(
  savedMethod,
  /setupPaymentOperation:[\s\S]*credentialVersionId: true/
)
assert.match(
  savedMethod,
  /initialPayment:[\s\S]*refunds:/
)

const webhookMethodStart = webhook.indexOf(
  "async function processPaymentMethodWebhook"
)
const webhookMethodEnd = webhook.indexOf(
  "async function processAccountWebhook",
  webhookMethodStart
)
const webhookInvalidation = webhook.slice(webhookMethodStart, webhookMethodEnd)
assert.match(
  webhookInvalidation,
  /providerPaymentMethodAuthorityLockKey\(\{[\s\S]*pg_advisory_xact_lock\(hashtextextended/
)
assert.match(
  webhookInvalidation,
  /providerPaymentMethod\.update[\s\S]*reusable: false[\s\S]*storedPaymentMandate\.updateMany/
)

console.log("provider charge authority boundary logic passed")

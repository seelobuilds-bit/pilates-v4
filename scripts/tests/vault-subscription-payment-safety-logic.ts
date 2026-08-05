import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildVaultPaymentReference,
  buildVaultProviderTransitionLockKey,
  isStripeSubscriptionReference,
  isVaultProviderCancellationConfirmed,
  parseVaultPaymentReference,
  resolveVaultProviderLocalStatus,
} from "../../src/lib/vault-subscription-safety"

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

assert.equal(buildVaultPaymentReference("payment_123"), "vault_payment:payment_123")
assert.equal(parseVaultPaymentReference("vault_payment:payment_123"), "payment_123")
assert.equal(parseVaultPaymentReference("sub_123"), null)
assert.throws(() => buildVaultPaymentReference("payment:unsafe"))
assert.equal(isStripeSubscriptionReference("sub_123ABC"), true)
assert.equal(isStripeSubscriptionReference("vault_payment:payment_123"), false)
assert.equal(isStripeSubscriptionReference("sub_bad-value"), false)
assert.equal(
  buildVaultProviderTransitionLockKey("subscriber_123"),
  "vault_provider_transition:subscriber_123"
)
assert.throws(() => buildVaultProviderTransitionLockKey("subscriber:unsafe"))

assert.equal(
  isVaultProviderCancellationConfirmed({
    id: "sub_123",
    status: "active",
    cancel_at_period_end: true,
  }),
  true
)
assert.equal(
  isVaultProviderCancellationConfirmed({
    id: "sub_123",
    status: "canceled",
    cancel_at_period_end: false,
  }),
  true
)
assert.equal(
  isVaultProviderCancellationConfirmed({
    id: "sub_123",
    status: "active",
    cancel_at_period_end: false,
    canceled_at: null,
  }),
  false
)

const delayedCancellationEvent = {
  id: "sub_123",
  status: "active",
  cancel_at_period_end: true,
}
const authoritativeResumedSubscription = {
  id: "sub_123",
  status: "active",
  cancel_at_period_end: false,
  canceled_at: null,
}
assert.equal(resolveVaultProviderLocalStatus(delayedCancellationEvent), "cancelled")
assert.equal(
  resolveVaultProviderLocalStatus(authoritativeResumedSubscription),
  "active",
  "a delayed cancellation event must not override Stripe's current resumed state"
)

const delayedActiveOrPaidInvoiceEvent = {
  id: "sub_123",
  status: "active",
  cancel_at_period_end: false,
}
const authoritativeScheduledCancellation = {
  id: "sub_123",
  status: "active",
  cancel_at_period_end: true,
}
const authoritativeDeletedSubscription = {
  id: "sub_123",
  status: "canceled",
  cancel_at_period_end: false,
  canceled_at: 1_720_000_000,
}
assert.equal(resolveVaultProviderLocalStatus(delayedActiveOrPaidInvoiceEvent), "active")
assert.equal(
  resolveVaultProviderLocalStatus(authoritativeScheduledCancellation),
  "cancelled",
  "a delayed active or paid-invoice event must preserve the current scheduled cancellation"
)
assert.equal(
  resolveVaultProviderLocalStatus(authoritativeDeletedSubscription),
  "cancelled",
  "a delayed active or paid-invoice event must not revive a deleted subscription"
)

const confirmation = readSource(
  "src/app/api/booking/[subdomain]/confirm-subscription/route.ts"
)
const cancellation = readSource(
  "src/app/api/booking/[subdomain]/cancel-subscription/route.ts"
)
const renewal = readSource(
  "src/app/api/booking/[subdomain]/renew-subscription/route.ts"
)
const stripeWebhook = readSource("src/app/api/webhooks/stripe/route.ts")
const refundService = readSource("src/lib/payment-refund-service.ts")
const vaultSafety = readSource("src/lib/vault-subscription-safety.ts")
const vaultFinalization = readSource("src/lib/vault-payment-finalization.ts")
const createIntent = readSource(
  "src/app/api/booking/[subdomain]/create-subscription-intent/route.ts"
)

const stripeRetrieveIndex = confirmation.indexOf("paymentIntents.retrieve")
const finalizerCallIndex = confirmation.indexOf(
  "const result = await finalizeVerifiedVaultPaymentSuccess"
)
const paymentLockIndex = vaultFinalization.indexOf('FROM "Payment" WHERE id = ${input.paymentId} FOR UPDATE')
const lockedPaymentIndex = vaultFinalization.indexOf("const lockedPayment = await tx.payment.findFirst")
const refundStatusIndex = vaultFinalization.indexOf('lockedPayment.status === "REFUNDED"')
const refundLedgerIndex = vaultFinalization.indexOf("lockedPayment.refunds.length > 0")
const paymentSucceededWriteIndex = vaultFinalization.indexOf("await tx.payment.update")

assert.ok(stripeRetrieveIndex >= 0, "Vault confirmation must retrieve the exact PaymentIntent")
assert.ok(
  finalizerCallIndex > stripeRetrieveIndex,
  "provider verification must happen before local entitlement settlement"
)
assert.ok(paymentLockIndex >= 0, "shared Vault finalization must lock its Payment")
assert.ok(lockedPaymentIndex > paymentLockIndex, "confirmation must re-read Payment after locking")
assert.match(
  confirmation,
  /payment\.stripePaymentIntentId !== paymentIntentId[\s\S]*!accountScopeId[\s\S]*!isExactStripeProcessor/,
  "confirmation must require an exact pinned PI, account, and processor"
)
assert.match(
  confirmation,
  /runtime\.processor !== payment\.stripeProcessor[\s\S]*runtime\.accountScopeId !== accountScopeId/,
  "the Stripe runtime must exactly match the Payment's pinned scope"
)
assert.match(
  confirmation,
  /paymentIntent\.id !== paymentIntentId[\s\S]*paymentIntent\.status !== "succeeded"[\s\S]*paymentIntent\.amount !== payment\.amount[\s\S]*paymentIntent\.amount_received !== payment\.amount[\s\S]*normalizeCurrencyCode\(paymentIntent\.currency\)[\s\S]*metadata\?\.type !== "vault_subscription"[\s\S]*metadata\?\.studioId !== studio\.id[\s\S]*metadata\?\.clientId !== decoded\.clientId/,
  "provider status, amount, currency, purchase kind, studio, and client must all match"
)
assert.match(
  vaultFinalization,
  /refunds: \{[\s\S]*status: \{ notIn: \["FAILED", "CANCELED"\] \}/,
  "any committed or in-flight refund must be loaded under the Payment lock"
)
assert.ok(refundStatusIndex > lockedPaymentIndex)
assert.ok(refundLedgerIndex > refundStatusIndex)
assert.ok(
  refundLedgerIndex < paymentSucceededWriteIndex,
  "refund state must be rejected before Payment can be written SUCCEEDED"
)
assert.match(vaultFinalization, /revokeVaultAccessForFullyRefundedPayment\(tx, lockedPayment\.id\)/)
assert.match(vaultFinalization, /pg_advisory_xact_lock\(hashtext\(\$\{paymentReference\}\)\)/)
assert.match(
  vaultFinalization,
  /stripeSubscriptionId: paymentReference/,
  "paid Vault access must retain its exact local Payment reference"
)
assert.doesNotMatch(
  confirmation.slice(0, finalizerCallIndex),
  /status: "SUCCEEDED"/,
  "confirmation must not settle Payment outside the locked transaction"
)
assert.match(
  createIntent,
  /const payment = await db\.payment\.create[\s\S]*metadata: \{[\s\S]*paymentId: payment\.id/,
  "Vault checkout must persist a Payment before creating the provider object and include its recovery id"
)
assert.match(
  createIntent,
  /idempotencyKey: `vault-subscription-intent:\$\{payment\.id\}:v1`/,
  "Vault PaymentIntent creation must be provider-idempotent"
)
assert.match(
  stripeWebhook,
  /metadata\?\.type === "vault_subscription"[\s\S]*metadata\?\.paymentId[\s\S]*finalizeVerifiedVaultPaymentSuccess/,
  "the verified webhook must recover and finalize payment-linked Vault access"
)

assert.match(
  vaultSafety,
  /stripeSubscriptionId: reference[\s\S]*status: \{ not: "refunded" \}[\s\S]*status: "refunded"[\s\S]*currentPeriodEnd: now/,
  "full refunds must idempotently block payment-linked Vault access"
)
const compatibilityIndex = refundService.indexOf("async function recomputePaymentRefundCompatibility")
const compatibilityEnd = refundService.indexOf("return aggregate", compatibilityIndex)
const compatibilityBlock = refundService.slice(compatibilityIndex, compatibilityEnd)
assert.match(
  compatibilityBlock,
  /aggregate\.paymentStatus === "REFUNDED"[\s\S]*revokeVaultAccessForFullyRefundedPayment\(tx, payment\.id\)[\s\S]*tx\.payment\.update/,
  "Vault revocation and Payment REFUNDED compatibility must commit together"
)

const providerLockHelperIndex = vaultSafety.indexOf(
  "export async function lockVaultProviderTransition"
)
const providerAdvisoryLockIndex = vaultSafety.indexOf(
  "pg_advisory_xact_lock(hashtext(${lockKey}))",
  providerLockHelperIndex
)
const providerRowLockIndex = vaultSafety.indexOf(
  'FROM "VaultSubscriber" WHERE id = ${vaultSubscriberId} FOR UPDATE',
  providerLockHelperIndex
)
assert.ok(
  providerLockHelperIndex >= 0 &&
    providerAdvisoryLockIndex > providerLockHelperIndex &&
    providerRowLockIndex > providerAdvisoryLockIndex,
  "the shared provider transition helper must take one advisory lock and then the Vault row lock"
)

const cancellationTransactionIndex = cancellation.indexOf("const cancellation = await db.$transaction")
const cancellationLockIndex = cancellation.indexOf(
  "await lockVaultProviderTransition(tx, subscription.id)",
  cancellationTransactionIndex
)
const cancellationRereadIndex = cancellation.indexOf(
  "const current = await tx.vaultSubscriber.findFirst",
  cancellationLockIndex
)
const providerCallIndex = cancellation.indexOf(
  "await scheduleProviderVaultCancellation",
  cancellationRereadIndex
)
const localCancellationWriteIndex = cancellation.indexOf(
  "const cancelled = await tx.vaultSubscriber.updateMany",
  providerCallIndex
)
assert.ok(providerCallIndex >= 0, "provider-backed Vault cancellations must call Stripe")
assert.ok(
  cancellationTransactionIndex >= 0 &&
    cancellationLockIndex > cancellationTransactionIndex &&
    cancellationRereadIndex > cancellationLockIndex &&
    providerCallIndex > cancellationRereadIndex &&
    localCancellationWriteIndex > providerCallIndex,
  "cancellation must lock, re-read, confirm Stripe, and write local state in one ordered transaction"
)
assert.doesNotMatch(
  cancellation.slice(0, providerCallIndex),
  /subscription\.status === "cancelled"[\s\S]*success: true/,
  "legacy local cancelled state must not bypass provider confirmation"
)
assert.doesNotMatch(
  cancellation,
  /subscription\.stripeConnectedAccountId \|\| studio\.stripeAccountId/,
  "provider cancellation must never fall back to the studio's current account"
)
assert.match(
  cancellation,
  /hasProviderSubscription[\s\S]*!currentAccountScopeId[\s\S]*PROVIDER_SCOPE_UNAVAILABLE[\s\S]*cancellation was not changed/,
  "a provider subscription without its pinned account must fail closed"
)
assert.match(
  cancellation,
  /subscriptions\.retrieve[\s\S]*providerSubscription\.id !== subscription\.stripeSubscriptionId[\s\S]*subscriptions\.update[\s\S]*isVaultProviderCancellationConfirmed\(updated\)/,
  "the exact provider subscription must be retrieved and the scheduled result confirmed"
)
assert.match(
  cancellation,
  /lockVaultProviderTransition\(tx, subscription\.id\)[\s\S]*current\.stripeSubscriptionId !== subscription\.stripeSubscriptionId[\s\S]*current\.stripeConnectedAccountId !== subscription\.stripeConnectedAccountId[\s\S]*current\.stripeProcessor !== subscription\.stripeProcessor/,
  "local state must take the shared lock and revalidate the exact provider identity"
)
assert.match(
  cancellation,
  /No local cancellation success was recorded/,
  "provider failures must not claim that local cancellation succeeded"
)

const vaultWebhookStart = stripeWebhook.indexOf(
  "async function reconcileVaultProviderSubscriptionFromStripe"
)
const vaultWebhookEnd = stripeWebhook.indexOf(
  "async function handleSubscriptionUpdated",
  vaultWebhookStart
)
assert.ok(vaultWebhookStart >= 0 && vaultWebhookEnd > vaultWebhookStart)
const vaultWebhookReconciliation = stripeWebhook.slice(vaultWebhookStart, vaultWebhookEnd)
assert.match(
  vaultWebhookReconciliation,
  /where: \{ stripeSubscriptionId, stripeProcessor: context\.processor \}[\s\S]*filterWebhookAccountScopedRecords/,
  "Vault subscription updates must remain pinned to exact provider identity and account scope"
)
const vaultWebhookLockIndex = vaultWebhookReconciliation.indexOf(
  "await lockVaultProviderTransition(tx, subscriber.id)"
)
const vaultWebhookRereadIndex = vaultWebhookReconciliation.indexOf(
  "const current = await tx.vaultSubscriber.findFirst",
  vaultWebhookLockIndex
)
const vaultWebhookRetrieveIndex = vaultWebhookReconciliation.indexOf(
  "runtime.stripe.subscriptions.retrieve",
  vaultWebhookRereadIndex
)
const vaultWebhookStatusIndex = vaultWebhookReconciliation.indexOf(
  "resolveVaultProviderLocalStatus(providerSubscription)",
  vaultWebhookRetrieveIndex
)
const vaultWebhookWriteIndex = vaultWebhookReconciliation.indexOf(
  "await tx.vaultSubscriber.updateMany",
  vaultWebhookStatusIndex
)
assert.ok(
  vaultWebhookLockIndex >= 0 &&
    vaultWebhookRereadIndex > vaultWebhookLockIndex &&
    vaultWebhookRetrieveIndex > vaultWebhookRereadIndex &&
    vaultWebhookStatusIndex > vaultWebhookRetrieveIndex &&
    vaultWebhookWriteIndex > vaultWebhookStatusIndex,
  "webhooks must take the shared lock, re-read local identity, retrieve current Stripe state, then update"
)
assert.match(
  vaultWebhookReconciliation,
  /runtime\.accountScopeId !== context\.accountScopeId[\s\S]*providerSubscription\.id !== current\.stripeSubscriptionId[\s\S]*metadata\.vaultSubscriberId[\s\S]*metadata\.studioId/,
  "the authoritative provider read must remain in the exact pinned processor, account, and local identity"
)
assert.match(
  vaultWebhookReconciliation,
  /current\.status === "refunded"[\s\S]*const period = getSubscriptionPeriod\(providerSubscription\)[\s\S]*updateData\.currentPeriodStart = period\.start[\s\S]*updateData\.currentPeriodEnd = period\.end/,
  "webhook reconciliation must preserve refunds and use current provider period dates"
)

const subscriptionUpdatedHandler = stripeWebhook.slice(
  stripeWebhook.indexOf("async function handleSubscriptionUpdated"),
  stripeWebhook.indexOf("async function handleSubscriptionDeleted")
)
const subscriptionDeletedHandler = stripeWebhook.slice(
  stripeWebhook.indexOf("async function handleSubscriptionDeleted"),
  stripeWebhook.indexOf("async function handleInvoicePaymentSucceeded")
)
const invoiceSucceededHandler = stripeWebhook.slice(
  stripeWebhook.indexOf("async function handleInvoicePaymentSucceeded"),
  stripeWebhook.indexOf("async function handleInvoicePaymentFailed")
)
const invoiceFailedHandler = stripeWebhook.slice(
  stripeWebhook.indexOf("async function handleInvoicePaymentFailed")
)
assert.match(
  subscriptionUpdatedHandler,
  /reconcileVaultProviderSubscriptionFromStripe\(subscription\.id, context\)/
)
assert.match(
  subscriptionDeletedHandler,
  /reconcileVaultProviderSubscriptionFromStripe\(subscription\.id, context\)/
)
assert.match(
  invoiceSucceededHandler,
  /reconcileVaultProviderSubscriptionFromStripe\(subscriptionId, context, \{[\s\S]*paidInvoice: invoice/,
  "a delayed paid invoice may update amount only after current subscription reconciliation"
)
assert.doesNotMatch(
  invoiceSucceededHandler,
  /vaultSubscriber\.updateMany\([\s\S]*status: "active"/,
  "invoice success must not directly reactivate Vault access"
)
assert.match(
  invoiceFailedHandler,
  /reconcileVaultProviderSubscriptionFromStripe\(subscriptionId, context\)/
)
assert.doesNotMatch(
  invoiceFailedHandler,
  /vaultSubscriber\.updateMany\([\s\S]*status: "past_due"/,
  "invoice failure must not directly overwrite newer cancellation or deletion state"
)

assert.match(
  renewal,
  /parseVaultPaymentReference\(providerReference\)[\s\S]*isStripeSubscriptionReference\(providerReference\)[\s\S]*if \(hasProviderSubscription\)/,
  "a local payment reference must never be sent to Stripe as a subscription ID"
)
assert.doesNotMatch(
  renewal,
  /stripeConnectedAccountId \|\| studio\.stripeAccountId/,
  "provider renewal must use only its pinned account"
)
assert.match(
  renewal,
  /vaultSubscriber\.updateMany\([\s\S]*status: "cancelled"[\s\S]*stripeSubscriptionId: subscription\.stripeSubscriptionId[\s\S]*resumed\.count !== 1/,
  "a stale resume must not overwrite a concurrent full-refund revocation"
)

const localRenewalStart = renewal.indexOf("if (paymentReferenceId)")
const providerRenewalStart = renewal.indexOf("if (hasProviderSubscription)")
const localRenewal = renewal.slice(localRenewalStart, providerRenewalStart)
const localPaymentLock = localRenewal.indexOf(
  'FROM "Payment" WHERE id = ${payment.id} FOR UPDATE'
)
const localPaymentReread = localRenewal.indexOf(
  "const lockedPayment = await tx.payment.findFirst"
)
const localRefundReread = localRenewal.indexOf(
  'status: { notIn: ["FAILED", "CANCELED"] }'
)
const localSubscriberLock = localRenewal.indexOf(
  'FROM "VaultSubscriber" WHERE id = ${subscription.id} FOR UPDATE'
)
const localResumeWrite = localRenewal.indexOf("await tx.vaultSubscriber.updateMany")
assert.ok(
  localRenewalStart >= 0 && providerRenewalStart > localRenewalStart,
  "local payment-backed renewal must have an isolated verification path"
)
assert.match(
  localRenewal,
  /id: paymentReferenceId[\s\S]*studioId: studio\.id[\s\S]*clientId: decoded\.clientId[\s\S]*payment\.stripeConnectedAccountId !== subscription\.stripeConnectedAccountId[\s\S]*payment\.stripeProcessor !== subscription\.stripeProcessor/,
  "the local reference must resolve to the exact client, studio, processor, and account Payment"
)
assert.match(
  localRenewal,
  /paymentIntents\.retrieve\([\s\S]*paymentIntent\.status !== "succeeded"[\s\S]*paymentIntent\.amount_received !== payment\.amount[\s\S]*latestChargeId !== payment\.stripeChargeId[\s\S]*metadata\?\.type !== "vault_subscription"[\s\S]*metadata\?\.planId !== subscription\.planId[\s\S]*metadata\?\.currentStripeProcessor !== expectedProcessorMetadata/,
  "local renewal must verify its exact succeeded Vault PaymentIntent in the pinned provider scope"
)
assert.ok(
  localPaymentLock >= 0 &&
    localPaymentReread > localPaymentLock &&
    localRefundReread > localPaymentReread &&
    localSubscriberLock > localRefundReread &&
    localResumeWrite > localSubscriberLock,
  "local renewal must lock Payment, re-read refunds, then lock and update Vault access"
)
assert.match(
  localRenewal,
  /lockedPayment\.status === "REFUNDED"[\s\S]*lockedPayment\.status === "PARTIALLY_REFUNDED"[\s\S]*lockedPayment\.refunds\.length > 0[\s\S]*PAYMENT_REFUND_CONFLICT/,
  "a full, partial, or in-flight refund must prevent local Vault renewal"
)

const providerRenewal = renewal.slice(providerRenewalStart)
const providerRenewalTransactionIndex = providerRenewal.indexOf(
  "const providerResume = await db.$transaction"
)
const providerRenewalLockIndex = providerRenewal.indexOf(
  "await lockVaultProviderTransition(tx, subscription.id)",
  providerRenewalTransactionIndex
)
const providerRenewalRereadIndex = providerRenewal.indexOf(
  "const current = await tx.vaultSubscriber.findFirst",
  providerRenewalLockIndex
)
const providerRenewalRetrieveIndex = providerRenewal.indexOf(
  "subscriptions.retrieve",
  providerRenewalRereadIndex
)
const providerRenewalWriteIndex = providerRenewal.indexOf(
  "const resumed = await tx.vaultSubscriber.updateMany",
  providerRenewalRetrieveIndex
)
assert.ok(
  providerRenewalTransactionIndex >= 0 &&
    providerRenewalLockIndex > providerRenewalTransactionIndex &&
    providerRenewalRereadIndex > providerRenewalLockIndex &&
    providerRenewalRetrieveIndex > providerRenewalRereadIndex &&
    providerRenewalWriteIndex > providerRenewalRetrieveIndex,
  "renewal must take the same lock, re-read, confirm Stripe, and write local state in one ordered transaction"
)
assert.match(
  renewal,
  /subscription\.status === "active" && !hasProviderSubscription/,
  "an active provider snapshot must not bypass the shared cancellation/resume lock"
)
assert.match(
  providerRenewal,
  /current\.stripeSubscriptionId !== providerReference[\s\S]*current\.stripeConnectedAccountId !== subscription\.stripeConnectedAccountId[\s\S]*current\.stripeProcessor !== subscription\.stripeProcessor[\s\S]*metadata\.vaultSubscriberId[\s\S]*metadata\.studioId/,
  "renewal must revalidate exact local and provider identity after taking the shared lock"
)

console.log("Vault subscription payment and cancellation safety checks passed")

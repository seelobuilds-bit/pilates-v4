import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const source = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-webhook-worker.ts"),
  "utf8"
)
const cron = readFileSync(
  join(process.cwd(), "src/app/api/cron/provider-webhooks/route.ts"),
  "utf8"
)
const fulfillment = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-checkout-fulfillment.ts"),
  "utf8"
)

assert.match(source, /eventIds\?: string\[\]/)
assert.match(source, /eventIds \? \{ id: \{ in: eventIds \} \} : \{\}/)
assert.match(cron, /getAll\("eventId"\)/)
assert.match(cron, /requestedEventIds\.length > 25/)
assert.match(cron, /eventIds: requestedEventIds\.length > 0/)
assert.match(cron, /Math\.min\(5, requested\)/)
assert.match(
  cron,
  /if \(requestedEventIds\.length > 0\) \{[\s\S]*targeted: true[\s\S]*webhooks[\s\S]*ranAt/,
  "targeted recovery must not continue into unrelated global reconciliation work"
)

assert.match(source, /FOR UPDATE/)
assert.match(source, /canClaimProviderWebhookEvent/)
assert.match(source, /providerAccountId: event\.providerAccount\.id/)
assert.match(source, /providerPaymentResultIdentityMatches\(candidate, result\)/)
assert.match(source, /providerPaymentResultHasExactReference\(candidate, result\)/)
assert.match(source, /credentialVersionId: operation\.credentialVersionId/)
assert.match(source, /completeApprovedProviderCheckout/)
assert.match(source, /providerWebhookPaymentReferenceAliases/)
assert.match(source, /providerResourceId: \{ in: signedProviderReferences \}/)
assert.match(source, /providerTransactionId: \{ in: signedProviderReferences \}/)
assert.match(source, /resourcePayment\.id !== hintedPaymentId/)
assert.match(source, /signedResourceMatchesPinnedPayment/)
assert.match(
  source,
  /operation\.status === "SUCCEEDED"[\s\S]*signedResourceMatchesPinnedPayment[\s\S]*payment\.status === "REFUNDED"[\s\S]*payment\.status === "PARTIALLY_REFUNDED"[\s\S]*return "PROCESSED" as const/,
  "a payment update after a confirmed refund must not replay the original entitlement settlement"
)
assert.match(source, /recordProviderPaymentOperationOutcome/)
assert.match(source, /settleTerminalProviderCheckout/)
assert.match(source, /settleTerminalProviderCheckoutDurably/)
assert.match(source, /PROVIDER_SETTLEMENT_RETRY_REQUIRED/)
assert.match(source, /providerSettlementRetryAt/)
assert.match(source, /settlePaymentWebhookOperationDurably\(terminal\)/)
const paymentWebhookStart = source.indexOf("async function processPaymentWebhook")
const paymentWebhookEnd = source.indexOf(
  "async function processRefundWebhook",
  paymentWebhookStart
)
assert.ok(paymentWebhookStart >= 0 && paymentWebhookEnd > paymentWebhookStart)
const paymentWebhook = source.slice(paymentWebhookStart, paymentWebhookEnd)
const firstIdentityCheck = paymentWebhook.indexOf(
  "providerPaymentResultIdentityMatches(candidate, result)"
)
const approvedCompletion = paymentWebhook.indexOf(
  "completeApprovedProviderCheckout"
)
const secondIdentityCheck = paymentWebhook.indexOf(
  "providerPaymentResultIdentityMatches(candidate, result)",
  firstIdentityCheck + 1
)
const outcomeWrite = paymentWebhook.indexOf(
  "recordProviderPaymentOperationOutcome"
)
assert.ok(
  firstIdentityCheck >= 0 &&
    approvedCompletion > firstIdentityCheck &&
    secondIdentityCheck > approvedCompletion &&
    outcomeWrite > secondIdentityCheck,
  "a signed approved checkout may complete only after its first exact identity check, and the completed result must be checked again before recording"
)
const durableSettlementStart = source.indexOf(
  "async function settlePaymentWebhookOperationDurably"
)
const durableSettlementEnd = source.indexOf(
  "async function claimWebhookEvent",
  durableSettlementStart
)
assert.ok(
  durableSettlementStart >= 0 && durableSettlementEnd > durableSettlementStart
)
const durableSettlement = source.slice(
  durableSettlementStart,
  durableSettlementEnd
)
assert.match(
  durableSettlement,
  /operation\.status === "SUCCEEDED"[\s\S]*operation\.status === "TERMINAL_FAILED"[\s\S]*operation\.status === "CANCELED"[\s\S]*settleTerminalProviderCheckoutDurably\(\{ operation \}\)[\s\S]*operation\.status === "REQUIRES_ACTION"[\s\S]*settleTerminalProviderCheckout\(operation\)/,
  "terminal outcomes use the durable handoff while action-required renewals still reach local cleanup"
)
assert.match(
  source,
  /const needsDurableCheckoutSettlement[\s\S]*errorCode: needsDurableCheckoutSettlement[\s\S]*PROVIDER_SETTLEMENT_RETRY_REQUIRED/,
  "a terminal one-time checkout webhook must persist the local-settlement marker atomically"
)
assert.match(fulfillment, /finalizeGenericBookingCheckout/)
assert.match(fulfillment, /finalizeGenericCreditCheckout/)
assert.match(fulfillment, /settleGenericStoreCheckout/)
assert.match(source, /reconcileProviderNeutralRefundEvent/)
assert.match(source, /event\.providerCreatedAt \|\| event\.receivedAt/)
assert.match(source, /REFUND_ACCOUNT_SCOPE_MISMATCH/)
assert.match(
  source,
  /processAccountWebhook[\s\S]*getPaymentProviderAccountService\(\)\.revalidate[\s\S]*status: "RESTRICTED"[\s\S]*acceptsNewPayments: false[\s\S]*ACCOUNT_REVALIDATION_FAILED/,
  "a signed account event must canonically revalidate health and stop new payments when that read fails"
)
assert.match(
  source,
  /current\.resourceType === "ACCOUNT"[\s\S]*processAccountWebhook\(event\)/,
  "account lifecycle events must not be silently ignored"
)
assert.match(source, /processSubscriptionWebhook/)
assert.match(source, /processPaymentMethodWebhook/)
assert.match(source, /processPayPalCreatedPaymentMethodWebhook/)
assert.match(
  source,
  /VAULT\.PAYMENT-TOKEN\.CREATED[\s\S]*processPayPalCreatedPaymentMethodWebhook\(event\)/,
  "a delayed PayPal vault token must enter the exact saved-card recovery path",
)
const paypalVaultRecoveryStart = source.indexOf(
  "async function processPayPalCreatedPaymentMethodWebhook",
)
const paypalVaultRecoveryEnd = source.indexOf(
  "async function processPaymentMethodWebhook",
  paypalVaultRecoveryStart,
)
assert.ok(
  paypalVaultRecoveryStart >= 0 &&
    paypalVaultRecoveryEnd > paypalVaultRecoveryStart,
)
const paypalVaultRecovery = source.slice(
  paypalVaultRecoveryStart,
  paypalVaultRecoveryEnd,
)
assert.match(paypalVaultRecovery, /providerPaymentMethodRefId: null/)
assert.match(paypalVaultRecovery, /consentedOperations\.length !== 1/)
assert.match(paypalVaultRecovery, /PAYPAL_VAULT_CREATED_PAYMENT_AMBIGUOUS/)
assert.match(paypalVaultRecovery, /PAYPAL_VAULT_CREATED_PAYMENT_NOT_READY/)
assert.match(paypalVaultRecovery, /verifyAndPersistCustomerSavedMethod/)
assert.match(paypalVaultRecovery, /paypalVaultRecoveredByWebhookEventId/)
assert.match(source, /processDisputeWebhook/)
assert.match(source, /normalizeProviderDisputeWebhookEvent/)
assert.match(source, /planProviderDisputeUpsert/)
assert.match(source, /selectStableProviderDisputePaymentId/)
assert.match(
  source,
  /current\.resourceType === "DISPUTE"[\s\S]*processDisputeWebhook\(event, current\)/,
  "signed dispute webhooks must reach the canonical liability ledger",
)
assert.match(
  source,
  /current\.resourceType === "UNKNOWN"[\s\S]*event\.eventType\.toUpperCase\(\)\.startsWith\("DISPUTE_"\)[\s\S]*DISPUTE_NORMALIZATION_FAILED/,
  "a malformed provider dispute must retry or dead-letter instead of being ignored",
)
const disputeStart = source.indexOf("async function processDisputeWebhook")
const disputeEnd = source.indexOf(
  "async function processSubscriptionWebhook",
  disputeStart,
)
assert.ok(disputeStart >= 0 && disputeEnd > disputeStart)
const disputeProcessor = source.slice(disputeStart, disputeEnd)
assert.match(disputeProcessor, /FROM "PaymentProviderAccount"[\s\S]*FOR UPDATE/)
assert.match(disputeProcessor, /FROM "Payment"[\s\S]*FOR UPDATE/)
assert.match(disputeProcessor, /FROM "PaymentDispute"[\s\S]*FOR UPDATE/)
assert.match(disputeProcessor, /providerAccountId_providerDisputeId/)
assert.match(disputeProcessor, /paymentDispute\.create/)
assert.match(disputeProcessor, /paymentDispute\.update/)
assert.doesNotMatch(
  disputeProcessor,
  /(?:booking|credit|membership|vaultSubscriber|vaultBundleSubscription|merchOrder)\.(?:create|update|delete)/,
  "a chargeback event must never mutate an entitlement",
)
assert.match(
  source,
  /DISPUTE_PAYMENT_IDENTITY_MISSING/,
  "a dispute with no exact local or provider payment reference must remain retryable/manual",
)
assert.match(source, /DISPUTE_PAYMENT_IDENTITY_AMBIGUOUS/)
assert.match(source, /DISPUTE_PAYMENT_IDENTITY_MISMATCH/)
assert.match(
  source,
  /async function resolveDisputePayment[\s\S]*studioId: event\.providerAccount\.studioId[\s\S]*providerAccountId: event\.providerAccount\.id[\s\S]*take: 2[\s\S]*candidateIds\.size > 1/,
  "dispute lookup must be same-studio, same-account, bounded, and ambiguity-intolerant",
)
assert.match(source, /WEBHOOK_\$\{current\.resourceType\}_PROCESSOR_PENDING/)
assert.match(source, /MAX_WEBHOOK_ATTEMPTS/)
assert.match(cron, /Bearer \$\{process\.env\.CRON_SECRET\}/)
assert.match(cron, /HQ_ADMIN/)
assert.match(cron, /processProviderPaymentReconciliation/)

console.log("provider webhook worker logic passed")

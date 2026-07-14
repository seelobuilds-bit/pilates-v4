import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const source = (relativePath: string) => readFileSync(join(root, relativePath), "utf8")

const captured = source("src/lib/ryft-captured-fulfillment.ts")
const booking = source("src/lib/ryft-booking-fulfillment.ts")
const commerce = source("src/lib/commerce-payment-fulfillment.ts")
const rollback = source("src/lib/ryft-checkout-rollback.ts")
const projection = source("src/lib/ryft-webhook-projection.ts")
const webhookStore = source("src/lib/ryft-webhook-store.ts")
const recovery = source("src/app/api/webhooks/ryft/recover/route.ts")
const automationWorker = source("src/app/api/internal/automations/run/route.ts")
const recoveryCron = source("src/app/api/cron/ryft-recovery/route.ts")
const schema = source("prisma/schema.prisma")
const rolloutSql = source("prisma/sql/add_provider_neutral_payment_foundation.sql")
const vercel = JSON.parse(source("vercel.json")) as {
  crons?: Array<{ path: string; schedule: string }>
}

for (const kind of [
  "booking",
  "credits_only",
  "vault_subscription",
  "store_order",
  "vault_course",
]) {
  assert.ok(captured.includes(`\"${kind}\"`), `${kind} must be recoverable from capture`)
  assert.ok(captured.includes(`case \"${kind}\"`), `${kind} must have a fulfilment dispatch`)
}

for (const route of [
  "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
  "src/app/api/booking/[subdomain]/confirm-credit-purchase/route.ts",
  "src/app/api/booking/[subdomain]/confirm-subscription/route.ts",
]) {
  assert.ok(
    source(route).includes("confirmAndFulfilCapturedRyftCheckout"),
    `${route} must converge browser confirmation with webhook fulfilment`
  )
}

assert.match(
  captured,
  /RYFT_STORED_CREDENTIAL_MISSING[\s\S]{0,500}rollbackCapturedRyftCheckout/,
  "a captured recurring CIT without a stored credential must enter the full rollback path"
)
assert.match(
  captured,
  /VaultCourseUnavailableError[\s\S]{0,500}rollbackCapturedRyftCheckout/,
  "a deterministic post-capture Vault conflict must enter the full rollback path"
)
assert.match(
  commerce,
  /pg_advisory_xact_lock[\s\S]{0,220}vaultCoursePurchaseLockKey/,
  "Vault fulfilment must serialize all captured payments for one client and course"
)
assert.match(
  commerce,
  /ENROLLMENT_ALREADY_FULFILLED[\s\S]{0,2200}STORED_CREDENTIAL_AUTHORITY_MISSING/,
  "unfulfillable Vault captures must use typed rollback reasons"
)
const rollbackLockIndex = rollback.indexOf("FOR UPDATE")
const rollbackReservationIndex = rollback.indexOf("reservePaymentRefundAttempt(tx")
const rollbackExecutionIndex = rollback.lastIndexOf("executeReservedPaymentRefund(")
assert.ok(
  rollbackLockIndex >= 0 &&
    rollbackReservationIndex > rollbackLockIndex &&
    rollbackExecutionIndex > rollbackReservationIndex,
  "rollback must lock and durably reserve a full refund before provider I/O"
)
assert.doesNotMatch(
  rollback,
  /PaymentRefundRequestError/,
  "ambiguous or failed rollback requests must escape so the durable webhook worker retries"
)
assert.doesNotMatch(
  booking,
  /PaymentRefundRequestError/,
  "booking rollback ambiguity must also remain retryable"
)

// Each context uses a payment/client lock plus an exact domain artifact to
// turn a second captured delivery into a replay rather than a second grant.
assert.match(booking, /Payment\" WHERE id = \$\{paymentId\} FOR UPDATE/)
assert.match(booking, /activeBookings[\s\S]{0,1200}replayed: true/)
assert.match(booking, /tx\.booking\.findMany\(\{[\s\S]{0,120}where: \{ paymentId \}/)
assert.match(captured, /result\.kind === "CONSUMED"[\s\S]{0,120}ALREADY_CONSUMED/)
assert.match(captured, /Payment\" WHERE id = \$\{paymentId\} FOR UPDATE/)
assert.match(captured, /existingLedger[\s\S]{0,900}clientCreditGrant\.paymentId !== payment\.id/)
assert.match(captured, /replayed: Boolean\(existingLedger\)/)
assert.match(
  captured,
  /initialProviderPaymentId: payment\.providerPaymentSessionId[\s\S]{0,1800}replayed: true/,
  "Vault duplicates must replay the subscription created for the exact initial payment"
)
assert.match(captured, /Client\" WHERE id = \$\{payment\.clientId\} FOR UPDATE/)
assert.match(schema, /VaultSubscriber_provider_initialPayment_key/)
assert.match(rolloutSql, /VaultSubscriber_provider_initialPayment_key/)

assert.match(projection, /confirmAndFulfilCapturedRyftCheckout/)
for (const marker of [
  'Payment" WHERE id = ${payment.id} FOR UPDATE',
  "current.refunds.length > 0",
  "resolveRyftPaymentProjectionStatus(current.status, status)",
  "RYFT_PAYMENT_ALREADY_REFUNDED",
  "duplicate capture ignored because a refund is committed",
]) {
  assert.ok(
    projection.includes(marker),
    `duplicate captures must not resurrect refunds: missing ${marker}`
  )
}

assert.match(recovery, /ascending: false/)
assert.doesNotMatch(recovery, /ascending: true/)
assert.match(recovery, /rotateAccounts/)
assert.match(recovery, /processRyftWebhookBatch\(\{ limit: 50 \}\)/)
assert.doesNotMatch(
  recovery,
  /if \(inserted > 0\)/,
  "Events API recovery must retry the durable inbox even when every fetched event is a duplicate",
)
assert.match(
  webhookStore,
  /orderBy: \[\{ providerCreatedAt: \"asc\" \}, \{ receivedAt: \"asc\" \}\]/,
  "the inbox must project the newest recovered window chronologically"
)
assert.match(automationWorker, /processRyftWebhookBatch\(\{ limit: webhookLimit \}\)/)
assert.match(automationWorker, /ryftWebhooks,/)
assert.match(recoveryCron, /authorization[\s\S]{0,100}`Bearer \$\{secret\}`/)
assert.match(recoveryCron, /isRyftEnabled\(\)/)
assert.match(recoveryCron, /AUTOMATION_WORKER_SECRET/)
assert.match(recoveryCron, /rotateAccounts: true/)
assert.equal(
  vercel.crons?.find((cron) => cron.path === "/api/cron/ryft-recovery")?.schedule,
  "*/10 * * * *"
)

console.log("ryft captured fulfilment and recovery logic passed")

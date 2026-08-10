import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  matchProviderReconciliationPayment,
  paymentOperationStatusFromProviderResult,
  providerPaymentResultHasExactReference,
  providerPaymentResultIdentityMatches,
  type ProviderReconciliationCandidate,
} from "../../src/lib/payments/provider-reconciliation-matching"
import {
  providerWebhookPaymentReferenceAliases,
  squareOrderPaymentReference,
} from "../../src/lib/payments/provider-payment-reference"
import {
  PROVIDER_RECONCILIATION_MAX_PROCESSING_CHECKS,
  planProviderProcessingReconciliation,
} from "../../src/lib/payments/provider-reconciliation-worker"
import {
  PROVIDER_SETTLEMENT_RETRY_REQUIRED,
  providerSettlementRetryAt,
} from "../../src/lib/payments/provider-settlement-retry"
import type { ProviderPaymentResult } from "../../src/lib/payments/provider-types"

const candidate: ProviderReconciliationCandidate = {
  operationId: "operation_1",
  paymentId: "payment_1",
  provider: "MOLLIE",
  accountScopeId: "profile_1",
  amountMinor: 2500,
  currency: "eur",
  idempotencyKey: "payment:create:operation_1",
  providerResourceId: null,
  providerSessionId: null,
  providerTransactionId: null,
}

function result(overrides: Partial<ProviderPaymentResult> = {}): ProviderPaymentResult {
  return {
    provider: "MOLLIE",
    accountScopeId: "profile_1",
    providerPaymentId: "tr_1",
    status: "SUCCEEDED",
    amountMinor: 2500,
    currency: "EUR",
    rawReference: { localPaymentId: "payment_1" },
    ...overrides,
  }
}

const exact = matchProviderReconciliationPayment(candidate, [result()])
assert.equal(exact.kind, "MATCH")
assert.equal(
  exact.kind === "MATCH" ? paymentOperationStatusFromProviderResult(exact.result) : null,
  "SUCCEEDED"
)

assert.equal(
  matchProviderReconciliationPayment(candidate, [
    result({ rawReference: {}, providerCreatedAt: new Date() }),
  ]).kind,
  "NO_MATCH",
  "same amount and nearby time must never be treated as identity"
)
assert.equal(
  providerPaymentResultIdentityMatches(candidate, result({ rawReference: {} })),
  true,
  "account, amount, and currency validate the financial scope but do not prove which local payment it is"
)
assert.equal(
  providerPaymentResultHasExactReference(candidate, result({ rawReference: {} })),
  false,
  "a metadata hint plus matching amount must not become an exact identity"
)
assert.equal(
  providerPaymentResultHasExactReference(
    candidate,
    result({ rawReference: { localPaymentId: "payment_2" } })
  ),
  false,
  "a provider-returned different local payment identity must fail closed"
)
assert.equal(
  providerPaymentResultHasExactReference(
    { ...candidate, providerChargeId: "charge_exact" },
    result({ providerChargeId: "charge_exact", rawReference: {} })
  ),
  true,
  "an already-pinned provider charge is an exact provider-resource correlation"
)

assert.equal(
  matchProviderReconciliationPayment(candidate, [
    result({ amountMinor: 2400 }),
  ]).kind,
  "IDENTITY_MISMATCH"
)

assert.equal(
  matchProviderReconciliationPayment(candidate, [
    result({ providerPaymentId: "tr_1" }),
    result({ providerPaymentId: "tr_2" }),
  ]).kind,
  "AMBIGUOUS"
)

assert.equal(
  matchProviderReconciliationPayment(
    { ...candidate, paymentId: "payment_2" },
    [result({ rawReference: { checkoutReference: candidate.idempotencyKey } })]
  ).kind,
  "MATCH",
  "a provider-returned exact idempotency reference is safe to match"
)

assert.equal(
  matchProviderReconciliationPayment(
    { ...candidate, providerResourceId: "tr_pinned" },
    [result({ providerPaymentId: "tr_pinned", rawReference: {} })]
  ).kind,
  "MATCH",
  "an already-pinned provider resource is safe to retrieve"
)

const squareOrderCandidate: ProviderReconciliationCandidate = {
  ...candidate,
  provider: "SQUARE",
  accountScopeId: "L_STUDIO_1",
  providerResourceId: "sq-order:order_1",
  providerTransactionId: "sq-order:order_1",
}
const squarePayment = result({
  provider: "SQUARE",
  accountScopeId: "L_STUDIO_1",
  providerPaymentId: "sq_payment_1",
  rawReference: { orderId: "order_1" },
})
assert.equal(
  matchProviderReconciliationPayment(squareOrderCandidate, [squarePayment]).kind,
  "MATCH",
  "a canonical Square payment may replace only its exact pinned order alias"
)
assert.equal(
  matchProviderReconciliationPayment(squareOrderCandidate, [
    { ...squarePayment, rawReference: { orderId: "order_2" } },
  ]).kind,
  "NO_MATCH",
  "a Square payment from another order must not match by amount or account"
)
assert.equal(
  providerPaymentResultHasExactReference(squareOrderCandidate, {
    ...squarePayment,
    providerPaymentId: "sq-order:order_1",
    rawReference: { orderId: "order_2" },
  }),
  false,
  "an order-shaped resource id cannot bypass the canonical Square order alias check"
)
assert.equal(squareOrderPaymentReference("order_1"), "sq-order:order_1")
assert.deepEqual(
  providerWebhookPaymentReferenceAliases("SQUARE", { orderId: "order_1" }),
  ["sq-order:order_1"],
  "a verified Square webhook can use its exact order id only as a lookup alias"
)
assert.deepEqual(
  providerWebhookPaymentReferenceAliases("STRIPE", { orderId: "order_1" }),
  [],
  "Square order aliases must never apply to another provider"
)
assert.deepEqual(
  providerWebhookPaymentReferenceAliases("SQUARE", { orderId: " order_1" }),
  [],
  "malformed webhook aliases must fail closed"
)

assert.equal(
  paymentOperationStatusFromProviderResult(result({ status: "PROCESSING" })),
  "IN_PROGRESS"
)
assert.equal(
  paymentOperationStatusFromProviderResult(result({ status: "REQUIRES_ACTION" })),
  "REQUIRES_ACTION"
)

const processingNow = new Date("2026-08-04T12:00:00.000Z")
const firstProcessingCheck = planProviderProcessingReconciliation({
  previousChecks: 0,
  now: processingNow,
  maxChecks: 3,
})
assert.deepEqual(firstProcessingCheck, {
  checkCount: 1,
  manualReview: false,
  nextRetryAt: new Date("2026-08-04T12:15:00.000Z"),
})
assert.deepEqual(
  planProviderProcessingReconciliation({
    previousChecks: 2,
    now: processingNow,
    maxChecks: 3,
  }),
  {
    checkCount: 3,
    manualReview: true,
    nextRetryAt: null,
  },
  "repeated processing reads must end in a visible bounded manual-review state"
)
assert.equal(
  PROVIDER_RECONCILIATION_MAX_PROCESSING_CHECKS,
  7 * 24 * 4,
  "the automatic processing window is bounded to seven days at 15-minute checks"
)
assert.equal(PROVIDER_SETTLEMENT_RETRY_REQUIRED, "PROVIDER_SETTLEMENT_RETRY_REQUIRED")
assert.equal(
  providerSettlementRetryAt(processingNow).toISOString(),
  "2026-08-04T12:15:00.000Z",
  "failed local settlement must be selected again without another provider write"
)

const workerSource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-reconciliation-worker.ts"),
  "utf8"
)
assert.match(
  workerSource,
  /operationId\?: string[\s\S]*loadCandidates\(limit, now, operationId\)/,
  "support reconciliation must be able to target one exact operation"
)
const processingBranch = workerSource.slice(
  workerSource.indexOf('input.result.status === "PROCESSING"'),
  workerSource.indexOf("let status: PaymentOperationStatus")
)
assert.match(processingBranch, /status: "OUTCOME_UNKNOWN"/)
assert.match(processingBranch, /nextRetryAt: processing\.nextRetryAt/)
assert.match(processingBranch, /reconciliationProcessingChecks/)
assert.doesNotMatch(
  processingBranch,
  /chargeSavedPaymentMethod|createCheckoutSession|createPayment/,
  "a processing reconciliation check must be read-only at the provider boundary"
)
assert.match(
  workerSource,
  /lastErrorCode: \{ not: PROCESSING_MANUAL_REVIEW_CODE \}/,
  "exhausted processing checks must remain visible without being selected forever"
)
assert.match(workerSource, /settleTerminalProviderCheckoutDurably/)
assert.match(workerSource, /lastErrorCode: PROVIDER_SETTLEMENT_RETRY_REQUIRED/)
assert.match(
  workerSource,
  /status: \{ in: \["OUTCOME_UNKNOWN", "IN_PROGRESS"\] \}/,
  "expired provider writes must enter the read-only reconciliation worker"
)
assert.match(
  workerSource,
  /staleProviderWrite[\s\S]*status: staleProviderWrite \? "OUTCOME_UNKNOWN" : row\.status/,
  "a stale provider write must become unknown before any recovery action"
)
assert.match(
  workerSource,
  /paymentOperationAttempt\.updateMany\([\s\S]*status: "OUTCOME_UNKNOWN"/,
  "the attempt ledger must record the same unknown outcome"
)
const staleClaimBranch = workerSource.slice(
  workerSource.indexOf("async function claimCandidate"),
  workerSource.indexOf("async function settleWithDurableRetry")
)
assert.doesNotMatch(
  staleClaimBranch,
  /chargeSavedPaymentMethod|createCheckoutSession|createPayment/,
  "stale-write recovery must never make a second provider write"
)
assert.match(workerSource, /const seenCursors = new Set<string>\(\)/)
assert.match(workerSource, /Provider reconciliation returned a repeated cursor/)

console.log("provider reconciliation logic passed")

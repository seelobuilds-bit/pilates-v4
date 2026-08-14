import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertProviderRefundWebhookPayloadIdentity,
  extractProviderRefundExactReferences,
  isProviderRefundReconciliationOperationStatus,
  matchProviderReconciliationRefund,
  matchProviderRefundWebhookAttempt,
  type ProviderRefundReconciliationCandidate,
} from "../../src/lib/payments/provider-refund-reconciliation"
import { readProviderRefundReconciliationResults } from "../../src/lib/payments/provider-refund-reconciliation-read"
import type { PaymentProviderAdapter } from "../../src/lib/payments/provider-adapter"
import type {
  ProviderExecutionContext,
  ProviderRefundResult,
} from "../../src/lib/payments/provider-types"

const candidate: ProviderRefundReconciliationCandidate = {
  operationId: "operation_1",
  refundAttemptId: "refund_attempt_1",
  paymentId: "payment_1",
  provider: "STRIPE",
  accountScopeId: "merchant_1",
  providerPaymentId: "provider_payment_1",
  amountMinor: 2500,
  currency: "eur",
  idempotencyKey: "refund-idempotency-1",
  providerRefundId: null,
}

assert.equal(isProviderRefundReconciliationOperationStatus("OUTCOME_UNKNOWN"), true)
assert.equal(isProviderRefundReconciliationOperationStatus("IN_PROGRESS"), true)
assert.equal(isProviderRefundReconciliationOperationStatus("SUCCEEDED"), false)

function result(
  overrides: Partial<ProviderRefundResult> = {}
): ProviderRefundResult {
  return {
    provider: "STRIPE",
    accountScopeId: "merchant_1",
    providerRefundId: "provider_refund_1",
    providerPaymentId: "provider_payment_1",
    status: "SUCCEEDED",
    amountMinor: 2500,
    currency: "EUR",
    rawReference: { refundAttemptId: "refund_attempt_1" },
    ...overrides,
  }
}

assert.equal(
  matchProviderReconciliationRefund(candidate, [result()]).kind,
  "MATCH",
  "an ambiguous write is recoverable from its exact immutable refund-attempt id"
)
assert.equal(
  matchProviderReconciliationRefund(candidate, [
    result({
      rawReference: { refundIdempotencyKey: "refund-idempotency-1" },
    }),
  ]).kind,
  "MATCH",
  "the exact provider-returned idempotency reference is safe"
)
assert.equal(
  matchProviderReconciliationRefund(candidate, [
    result({ rawReference: {}, providerCreatedAt: new Date() }),
  ]).kind,
  "NO_MATCH",
  "same account, payment, amount, currency and nearby time are never identity"
)
assert.equal(
  matchProviderReconciliationRefund(
    { ...candidate, providerRefundId: "provider_refund_1" },
    [result({ rawReference: {} })]
  ).kind,
  "MATCH",
  "an already-pinned exact provider refund id is safe"
)
assert.equal(
  matchProviderReconciliationRefund(candidate, [
    result({ accountScopeId: "another_merchant" }),
  ]).kind,
  "IDENTITY_MISMATCH",
  "an exact local reference cannot override the pinned merchant account"
)
assert.equal(
  matchProviderReconciliationRefund(candidate, [
    result(),
    result({
      providerRefundId: "provider_refund_2",
      rawReference: { refundIdempotencyKey: "refund-idempotency-1" },
    }),
  ]).kind,
  "AMBIGUOUS",
  "two provider refunds claiming one immutable attempt require manual review"
)

const braintree = matchProviderReconciliationRefund(
  {
    ...candidate,
    provider: "PAYPAL_BRAINTREE",
    idempotencyKey: "bt-idempotency",
  },
  [
    result({
      provider: "PAYPAL_BRAINTREE",
      rawReference: {
        orderId:
          "current-00476aebcf537d935704de4fd6897a74",
      },
    }),
  ]
)
assert.equal(
  braintree.kind,
  "MATCH",
  "Braintree's deterministic order id is an exact provider reference"
)

const references = extractProviderRefundExactReferences({
  data: {
    metadata: {
      refundAttemptId: "refund_attempt_1",
      refundIdempotencyKey: "refund-idempotency-1",
    },
  },
})
assert.deepEqual(references.attemptIds, ["refund_attempt_1"])
assert.deepEqual(references.idempotencyKeys, ["refund-idempotency-1"])
assert.doesNotThrow(() =>
  assertProviderRefundWebhookPayloadIdentity(
    {
      amount: 2500,
      currency: "EUR",
      paymentIntentId: "provider_payment_1",
    },
    {
      amountMinor: 2500,
      currency: "eur",
      providerPaymentId: "provider_payment_1",
    }
  )
)
assert.throws(
  () =>
    assertProviderRefundWebhookPayloadIdentity(
      { amount: 2400, currency: "EUR" },
      {
        amountMinor: 2500,
        currency: "eur",
        providerPaymentId: "provider_payment_1",
      }
    ),
  /amount does not match/
)

const webhookCandidates = [
  {
    refundAttemptId: "refund_attempt_1",
    provider: "STRIPE" as const,
    providerRefundId: null,
    idempotencyKey: "refund-idempotency-1",
    operationIdempotencyKey: "refund-idempotency-1",
  },
]
assert.equal(
  matchProviderRefundWebhookAttempt(webhookCandidates, {
    providerRefundId: "provider_refund_1",
    references,
  }).kind,
  "MATCH",
  "the first signed webhook can pin an ambiguous refund by exact local metadata"
)
const paypalWebhookReferences = extractProviderRefundExactReferences({
  refundAttemptId: "paypal_refund_attempt_1",
  refundIdempotencyKey: "paypal-refund-idempotency-1",
  amountMinor: 2500,
  currency: "EUR",
})
assert.equal(
  matchProviderRefundWebhookAttempt(
    [{
      refundAttemptId: "paypal_refund_attempt_1",
      provider: "PAYPAL",
      providerRefundId: null,
      idempotencyKey: "paypal-refund-idempotency-1",
      operationIdempotencyKey: "paypal-refund-idempotency-1",
    }],
    {
      providerRefundId: "paypal_refund_1",
      references: paypalWebhookReferences,
    }
  ).kind,
  "MATCH",
  "a signed PayPal webhook must recover an exact reserved refund even when its API response was lost"
)
assert.doesNotThrow(() =>
  assertProviderRefundWebhookPayloadIdentity(
    {
      refundAttemptId: "paypal_refund_attempt_1",
      amountMinor: 2500,
      currency: "EUR",
    },
    {
      amountMinor: 2500,
      currency: "eur",
      providerPaymentId: "paypal_order_1",
    }
  )
)
assert.equal(
  matchProviderRefundWebhookAttempt(
    webhookCandidates.map((entry) => ({
      ...entry,
      providerRefundId: "provider_refund_1",
    })),
    { providerRefundId: "provider_refund_1", references }
  ).kind,
  "MATCH",
  "replaying the same signed webhook resolves to the same attempt"
)
assert.equal(
  matchProviderRefundWebhookAttempt(webhookCandidates, {
    providerRefundId: "provider_refund_unknown",
    references: extractProviderRefundExactReferences({ amount: 2500 }),
  }).kind,
  "NO_MATCH",
  "a webhook with no exact immutable reference remains manual review"
)
assert.equal(
  matchProviderRefundWebhookAttempt(
    webhookCandidates.map((entry) => ({
      ...entry,
      providerRefundId: "provider_refund_existing",
    })),
    { providerRefundId: "provider_refund_conflict", references }
  ).kind,
  "IDENTITY_CONFLICT",
  "an attempt already pinned to a different provider refund fails closed"
)

const workerSource = readFileSync(
  join(
    process.cwd(),
    "src/lib/payments/provider-refund-reconciliation-worker.ts"
  ),
  "utf8"
)
const refundServiceSource = readFileSync(
  join(process.cwd(), "src/lib/payment-refund-service.ts"),
  "utf8"
)
const webhookWorkerSource = readFileSync(
  join(process.cwd(), "src/lib/payments/provider-webhook-worker.ts"),
  "utf8"
)
const cronSource = readFileSync(
  join(process.cwd(), "src/app/api/cron/provider-webhooks/route.ts"),
  "utf8"
)

assert.match(
  cronSource,
  /privateJson/,
  "authenticated reconciliation results must never be served from a shared cache"
)

assert.match(workerSource, /type: "CREATE_REFUND"/)
assert.match(
  workerSource,
  /PROVIDER_REFUND_RECONCILABLE_OPERATION_STATUSES/,
  "both unknown writes and accepted asynchronous refunds must be polled"
)
assert.match(workerSource, /credentialVersionId: input\.row\.credentialVersionId/)
assert.match(
  workerSource,
  /refundId\?: string[\s\S]*loadCandidates\(remaining, now, refundId\)/,
  "support reconciliation must be able to target one exact refund without draining unrelated work"
)
assert.match(workerSource, /matchProviderReconciliationRefund/)
assert.match(workerSource, /PROVIDER_REFUND_RECONCILIATION_NO_EXACT_MATCH/)
assert.match(workerSource, /readProviderRefundReconciliationResults/)
assert.match(
  workerSource,
  /PROVIDER_REFUND_RECONCILIATION_READ_FAILED[\s\S]*No second refund was attempted/,
  "a failed provider read must be retried and left for manual review without another refund write"
)
assert.match(workerSource, /nextRetryAt:/)
assert.doesNotMatch(
  workerSource,
  /adapter\.createRefund/,
  "reconciliation must never issue a second irreversible refund write"
)
assert.match(refundServiceSource, /operation\.status === "OUTCOME_UNKNOWN"/)
assert.match(refundServiceSource, /matchProviderRefundWebhookAttempt/)
assert.match(webhookWorkerSource, /payload: event\.payload/)
assert.match(cronSource, /processProviderRefundReconciliation/)
assert.match(cronSource, /getAll\("refundId"\)/)
assert.match(
  cronSource,
  /requestedRefundIds\.length > 0[\s\S]*limit: 1[\s\S]*refundId: requestedRefundIds\[0\][\s\S]*targeted: true/,
  "an exact refund recovery must not continue into the broad provider backlog"
)
assert.match(cronSource, /Math\.min\(2, requestedReconciliation\)/)

const readContext: ProviderExecutionContext = {
  account: {
    providerAccountId: "provider_account_1",
    provider: "STRIPE",
    accountScopeId: "merchant_1",
    externalMerchantAccountId: "merchant_1",
    ownership: "STUDIO_OWNED",
    connectionType: "API_CREDENTIALS",
    credentialRef: "test:credential",
    credentialVersion: 1,
    environment: "SANDBOX",
    studioId: "studio_1",
    locationId: "location_1",
  },
  credentials: { secretKey: "test" },
}

async function readStrategyTests() {
  let retrieveCalls = 0
  let listingCalls = 0
  let createCalls = 0
  const statuses: ProviderRefundResult["status"][] = [
    "PROCESSING",
    "SUCCEEDED",
  ]
  const exactAdapter: PaymentProviderAdapter = {
    provider: "STRIPE",
    capabilities: new Set(["FULL_REFUNDS", "PAYMENT_RECONCILIATION"]),
    refundSettlementObservation: "RECONCILIATION",
    async inspectAccount() {
      return {
        valid: true,
        chargesEnabled: true,
        payoutsEnabled: true,
        merchantId: "merchant_1",
        businessName: null,
        country: null,
        defaultCurrency: "eur",
        problems: [],
        capabilities: ["FULL_REFUNDS", "PAYMENT_RECONCILIATION"],
      }
    },
    async createRefund() {
      createCalls += 1
      throw new Error("refund writes are forbidden in reconciliation")
    },
    async retrieveRefund() {
      const status = statuses[Math.min(retrieveCalls, statuses.length - 1)]!
      retrieveCalls += 1
      return result({ status, rawReference: {} })
    },
    async reconcile() {
      listingCalls += 1
      return { payments: [], refunds: [], nextCursor: null }
    },
  }

  const first = await readProviderRefundReconciliationResults({
    adapter: exactAdapter,
    context: readContext,
    providerPaymentId: candidate.providerPaymentId,
    providerRefundId: "provider_refund_1",
    refundAttemptId: candidate.refundAttemptId,
    idempotencyKey: candidate.idempotencyKey,
    from: new Date("2026-08-01T00:00:00.000Z"),
    to: new Date("2026-08-02T00:00:00.000Z"),
  })
  assert.equal(first.strategy, "EXACT")
  const firstMatch = matchProviderReconciliationRefund(
    { ...candidate, providerRefundId: "provider_refund_1" },
    first.results
  )
  assert.equal(firstMatch.kind, "MATCH")
  if (firstMatch.kind === "MATCH") {
    assert.equal(firstMatch.result.status, "PROCESSING")
  }

  const second = await readProviderRefundReconciliationResults({
    adapter: exactAdapter,
    context: readContext,
    providerPaymentId: candidate.providerPaymentId,
    providerRefundId: "provider_refund_1",
    refundAttemptId: candidate.refundAttemptId,
    idempotencyKey: candidate.idempotencyKey,
    from: new Date("2026-08-01T00:00:00.000Z"),
    to: new Date("2026-08-02T00:00:00.000Z"),
  })
  const secondMatch = matchProviderReconciliationRefund(
    { ...candidate, providerRefundId: "provider_refund_1" },
    second.results
  )
  assert.equal(secondMatch.kind, "MATCH")
  if (secondMatch.kind === "MATCH") {
    assert.equal(secondMatch.result.status, "SUCCEEDED")
  }
  assert.equal(retrieveCalls, 2)
  assert.equal(listingCalls, 0, "a pinned refund must not scan a listing feed when exact reads exist")
  assert.equal(createCalls, 0)

  const failedReadAdapter: PaymentProviderAdapter = {
    ...exactAdapter,
    async retrieveRefund() {
      throw new Error("provider temporarily unavailable")
    },
  }
  await assert.rejects(
    () => readProviderRefundReconciliationResults({
      adapter: failedReadAdapter,
      context: readContext,
      providerPaymentId: candidate.providerPaymentId,
      providerRefundId: "provider_refund_1",
      refundAttemptId: candidate.refundAttemptId,
      idempotencyKey: candidate.idempotencyKey,
      from: new Date("2026-08-01T00:00:00.000Z"),
      to: new Date("2026-08-02T00:00:00.000Z"),
    }),
    /temporarily unavailable/
  )
  assert.equal(listingCalls, 0, "an exact-read failure must not be hidden by a broad feed")
  assert.equal(createCalls, 0, "a read failure must never invoke createRefund")

  let paymentReadCalls = 0
  const paymentAdapter: PaymentProviderAdapter = {
    ...exactAdapter,
    async listPaymentRefunds(_context, providerPaymentId, identity) {
      paymentReadCalls += 1
      assert.equal(providerPaymentId, candidate.providerPaymentId)
      assert.equal(identity?.refundAttemptId, candidate.refundAttemptId)
      assert.equal(identity?.idempotencyKey, candidate.idempotencyKey)
      return [result({
        rawReference: { refundAttemptId: candidate.refundAttemptId },
      })]
    },
  }
  const paymentListed = await readProviderRefundReconciliationResults({
    adapter: paymentAdapter,
    context: readContext,
    providerPaymentId: candidate.providerPaymentId,
    providerRefundId: null,
    refundAttemptId: candidate.refundAttemptId,
    idempotencyKey: candidate.idempotencyKey,
    from: new Date("2026-08-01T00:00:00.000Z"),
    to: new Date("2026-08-02T00:00:00.000Z"),
  })
  assert.equal(paymentListed.strategy, "PAYMENT")
  assert.equal(paymentReadCalls, 1)
  assert.equal(listingCalls, 0, "an exact-payment read must be preferred over a broad provider feed")
  assert.equal(matchProviderReconciliationRefund(candidate, paymentListed.results).kind, "MATCH")
  assert.equal(createCalls, 0)

  const listingAdapter: PaymentProviderAdapter = {
    ...exactAdapter,
    retrieveRefund: undefined,
    async reconcile() {
      listingCalls += 1
      return {
        payments: [],
        refunds: [result({
          rawReference: { refundAttemptId: candidate.refundAttemptId },
        })],
        nextCursor: null,
      }
    },
  }
  const listed = await readProviderRefundReconciliationResults({
    adapter: listingAdapter,
    context: readContext,
    providerPaymentId: candidate.providerPaymentId,
    providerRefundId: null,
    refundAttemptId: candidate.refundAttemptId,
    idempotencyKey: candidate.idempotencyKey,
    from: new Date("2026-08-01T00:00:00.000Z"),
    to: new Date("2026-08-02T00:00:00.000Z"),
  })
  assert.equal(listed.strategy, "LISTING")
  assert.equal(matchProviderReconciliationRefund(candidate, listed.results).kind, "MATCH")
  assert.equal(createCalls, 0)
}

async function main() {
  await readStrategyTests()
  console.log("provider refund reconciliation logic passed")
}

void main()

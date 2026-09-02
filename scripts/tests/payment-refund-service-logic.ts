import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type Stripe from "stripe"
import {
  assertRefundLedgerRowsMatchPayment,
  assertStripePaymentIntentMatchesRefundPayment,
  assertStripeRefundBelongsToPayment,
  isDefinitiveStripeRefundRequestFailure,
  legacyCompatibilityAmountMinor,
  providerAgreementRefundEffectiveUntil,
} from "../../src/lib/payment-refund-service"
import {
  derivePaymentRefundAggregate,
  StripeRefundInvariantError,
} from "../../src/lib/stripe-refunds"
import {
  STRIPE_PROCESSOR_PRIMARY,
  type StripeRuntime,
} from "../../src/lib/stripe-payment-processor"

const root = process.cwd()
const read = (relativePath: string) => readFileSync(join(root, relativePath), "utf8")

async function run() {
  const refundTime = new Date("2026-08-13T18:20:00.000Z")
  assert.equal(
    providerAgreementRefundEffectiveUntil(
      new Date("2026-08-20T18:20:00.000Z"),
      refundTime
    ),
    null,
    "a future recurring agreement must be cancelled without an invalid end-before-start range"
  )
  assert.equal(
    providerAgreementRefundEffectiveUntil(
      new Date("2026-08-01T18:20:00.000Z"),
      refundTime
    )?.toISOString(),
    refundTime.toISOString()
  )
  assert.equal(
    providerAgreementRefundEffectiveUntil(null, refundTime)?.toISOString(),
    refundTime.toISOString()
  )

  assert.equal(
    isDefinitiveStripeRefundRequestFailure({
      statusCode: 400,
      type: "StripeInvalidRequestError",
    }),
    true
  )
  assert.equal(
    isDefinitiveStripeRefundRequestFailure({ statusCode: 403, type: "StripePermissionError" }),
    true
  )
  for (const ambiguous of [
    new Error("socket closed"),
    { statusCode: 408, type: "StripeConnectionError" },
    { statusCode: 409, type: "StripeIdempotencyError" },
    { statusCode: 429, type: "StripeRateLimitError" },
    { statusCode: 500, type: "StripeAPIError" },
  ]) {
    assert.equal(
      isDefinitiveStripeRefundRequestFailure(ambiguous),
      false,
      "an uncertain Stripe result must keep and replay the same attempt"
    )
  }

  const historicalFull = derivePaymentRefundAggregate(18_000, [
    {
      operationKey: "stripe-external:re_full",
      attemptNumber: 1,
      amountMinor: 18_000,
      status: "SUCCEEDED",
    },
  ])
  assert.equal(historicalFull.succeededAmountMinor, 18_000)
  assert.equal(historicalFull.overCommittedAmountMinor, 0)

  const historicalPartial = derivePaymentRefundAggregate(10_000, [
    {
      operationKey: "legacy-refund-baseline",
      attemptNumber: 1,
      amountMinor: 3_000,
      status: "SUCCEEDED",
    },
    {
      operationKey: "stripe-external:re_partial",
      attemptNumber: 1,
      amountMinor: 2_000,
      status: "SUCCEEDED",
    },
  ])
  assert.equal(historicalPartial.succeededAmountMinor, 5_000)
  assert.equal(historicalPartial.remainingUnreservedAmountMinor, 5_000)

  const payment = {
    id: "payment_1",
    amount: 10_000,
    currency: "eur",
    studioId: "studio_1",
    stripePaymentIntentId: "pi_1",
    stripeChargeId: "ch_1",
    stripeProcessor: "PRIMARY",
    stripeConnectedAccountId: "acct_1",
  }
  const succeededPaymentIntent = {
    id: "pi_1",
    amount: 10_000,
    amount_received: 10_000,
    currency: "eur",
    status: "succeeded",
    latest_charge: "ch_1",
  } as Pick<
    Stripe.PaymentIntent,
    "id" | "amount" | "amount_received" | "currency" | "status" | "latest_charge"
  >
  assert.deepEqual(
    assertStripePaymentIntentMatchesRefundPayment({
      payment,
      paymentIntent: succeededPaymentIntent,
    }),
    {
      paymentIntentId: "pi_1",
      chargeId: "ch_1",
      amountMinor: 10_000,
      currency: "eur",
    }
  )
  assert.throws(
    () =>
      assertStripePaymentIntentMatchesRefundPayment({
        payment,
        paymentIntent: { ...succeededPaymentIntent, currency: "gbp" },
      }),
    /currency does not match/
  )
  assert.throws(
    () =>
      assertStripePaymentIntentMatchesRefundPayment({
        payment,
        paymentIntent: { ...succeededPaymentIntent, amount_received: 9_999 },
      }),
    /amount\/amount_received does not match/
  )
  assert.throws(
    () =>
      assertStripePaymentIntentMatchesRefundPayment({
        payment: { ...payment, currency: "" },
        paymentIntent: succeededPaymentIntent,
      }),
    /currency is required/
  )

  const legacyPayment = {
    ...payment,
    status: "REFUNDED" as const,
    stripeRefundId: null,
    refundedAmount: 50,
    refundedAt: null,
    updatedAt: new Date("2026-07-12T00:00:00.000Z"),
  }
  assert.equal(
    legacyCompatibilityAmountMinor(legacyPayment),
    10_000,
    "REFUNDED status must conservatively reserve the full payment"
  )
  assert.throws(
    () =>
      legacyCompatibilityAmountMinor({
        ...legacyPayment,
        status: "SUCCEEDED",
        refundedAmount: -1,
      }),
    /refundedAmount is invalid/
  )
  assert.throws(
    () =>
      legacyCompatibilityAmountMinor({
        ...legacyPayment,
        status: "SUCCEEDED",
        refundedAmount: Number.NaN,
      }),
    /refundedAmount is invalid/
  )
  assert.throws(
    () =>
      legacyCompatibilityAmountMinor({
        ...legacyPayment,
        status: "PARTIALLY_REFUNDED",
        refundedAmount: null,
      }),
    /no reliable amount/
  )

  const scopedLedgerRow = {
    paymentId: payment.id,
    studioId: payment.studioId,
    currency: payment.currency,
    stripeProcessor: payment.stripeProcessor,
    stripeAccountScopeId: payment.stripeConnectedAccountId,
  }
  assert.doesNotThrow(() => assertRefundLedgerRowsMatchPayment(payment, [scopedLedgerRow]))
  assert.throws(
    () =>
      assertRefundLedgerRowsMatchPayment(payment, [
        { ...scopedLedgerRow, stripeAccountScopeId: "acct_other" },
      ]),
    /ledger scope, studio, or currency/
  )

  const retrievedCharges: unknown[][] = []
  const runtime = {
    processor: STRIPE_PROCESSOR_PRIMARY,
    accountScopeId: "acct_1",
    connectedAccountId: "acct_1",
    publishableKey: "pk_test",
    stripe: {
      charges: {
        retrieve: async (...args: unknown[]) => {
          retrievedCharges.push(args)
          return { id: "ch_1", payment_intent: "pi_1" }
        },
      },
    } as unknown as Stripe,
  } satisfies StripeRuntime
  await assert.doesNotReject(() =>
    assertStripeRefundBelongsToPayment({
      payment,
      refund: { payment_intent: null, charge: "ch_1" },
      runtime,
    })
  )
  assert.deepEqual(retrievedCharges[0], ["ch_1", { stripeAccount: "acct_1" }])
  await assert.rejects(
    () =>
      assertStripeRefundBelongsToPayment({
        payment,
        refund: { payment_intent: "pi_other", charge: "ch_1" },
        runtime,
      }),
    StripeRefundInvariantError
  )

  const service = read("src/lib/payment-refund-service.ts")
  assert.match(service, /export async function reservePaymentRefundAttempt\(/)
  assert.match(service, /tx: Prisma\.TransactionClient/)
  assert.match(service, /export async function executeReservedPaymentRefund\(/)
  assert.match(service, /SELECT id FROM "Payment" WHERE id = \$\{paymentId\} FOR UPDATE/)
  assert.match(service, /current_refund_attempt_id/)
  assert.match(service, /ambiguous_transport_result/)
  assert.match(
    service,
    /for \(const priorAttempt of operationAttempts\)[\s\S]*assertExistingOperationMatches\(priorAttempt/,
    "failed/canceled retries must preserve the first logical operation amount, source, and booking"
  )
  assert.match(
    service,
    /bookingCancellationRefundOperationConflict\(\{[\s\S]*operationKey: input\.operationKey,[\s\S]*priorAttempts: refunds,[\s\S]*policy was already fixed/,
    "a retry after the cutoff must not replace the first booking cancellation policy"
  )
  assert.match(service, /source: PAYMENT_REFUND_SOURCE_STRIPE_EXTERNAL/)
  assert.match(service, /bookingId: null,[\s\S]*stripe-external:/)
  const externalCreator = service.slice(
    service.indexOf("async function createOrFindExternalRefundAttempt"),
    service.indexOf("export async function reconcileStripeRefundEvent")
  )
  assert.doesNotMatch(
    externalCreator,
    /paymentRefund\.deleteMany/,
    "provisional charge reconciliation must retain legacy evidence"
  )
  assert.match(externalCreator, /excludeLegacyBaseline: input\.eventType === "charge\.refunded"/)
  assert.match(
    service,
    /input\.runtime\.stripe\.charges\.retrieve[\s\S]*reconcileStripeChargeRefunded/,
    "an external refund lifecycle event should reconcile the charge's complete refund history"
  )
  assert.match(
    service,
    /payment\.stripePaymentIntentId === input\.paymentIntentId[\s\S]*payment\.stripeChargeId === input\.chargeId/,
    "metadata alone must not select a payment without an exact provider identifier"
  )
  assert.match(
    service,
    /provider: null,[\s\S]*providerAccountId: null,[\s\S]*providerTransactionId: null,[\s\S]*providerSessionId: null/,
    "legacy Stripe refund discovery must not reinterpret provider-neutral compatibility ids"
  )
  assert.match(
    service,
    /attempt\?\.provider \|\| attempt\?\.providerAccountId[\s\S]*Provider-neutral Stripe refunds are reconciled by the pinned provider webhook/,
    "a duplicate delivery to the legacy Stripe endpoint must leave a provider-neutral refund to its pinned webhook"
  )
  assert.match(service, /starting_after: startingAfter/)
  assert.match(service, /source: PAYMENT_REFUND_SOURCE_LEGACY_BASELINE[\s\S]*deleteMany/)
  const execute = service.slice(
    service.indexOf("export async function executeReservedPaymentRefund"),
    service.indexOf("export async function requestPaymentRefund")
  )
  assert.ok(
    execute.indexOf("findStripeRefundForReservedAttempt") <
      execute.indexOf("preflightStripePaymentIntentForRefund") &&
      execute.indexOf("preflightStripePaymentIntentForRefund") <
        execute.indexOf("createStripeRefundForRuntime"),
    "provider discovery and PaymentIntent preflight must precede refund creation"
  )
  assert.match(service, /payment_intent: requireNonEmpty\(input\.paymentIntentId/)
  assert.match(service, /PAYMENT_REFUND_METADATA_ATTEMPT_ID.*input\.attempt\.id/)
  const authoritativeCharge = service.slice(
    service.indexOf("export async function reconcileStripeChargeRefunded"),
    service.length
  )
  assert.ok(
    authoritativeCharge.indexOf("authoritativeAggregate.succeededAmountMinor") <
      authoritativeCharge.indexOf("paymentRefund.deleteMany"),
    "legacy baseline deletion must follow authoritative amount validation"
  )

  const webhook = read("src/app/api/webhooks/stripe/route.ts")
  for (const eventType of ["refund.created", "refund.updated", "refund.failed", "charge.refunded"]) {
    assert.match(webhook, new RegExp(`case "${eventType.replace(".", "\\.")}"`))
  }
  assert.match(webhook, /reconcileStripeRefundEvent\(/)
  assert.match(webhook, /reconcileStripeChargeRefunded\(/)
  assert.match(
    webhook,
    /const COMMITTED_REFUND_STATUSES = \[[\s\S]*"REQUESTING"[\s\S]*"PENDING"[\s\S]*"REQUIRES_ACTION"[\s\S]*"SUCCEEDED"/,
    "booking payment success handlers should treat every committed refund state as authoritative"
  )
  assert.match(
    webhook,
    /function assertExactSucceededPaymentIntentForPayment[\s\S]*paymentIntent\.amount !== payment\.amount[\s\S]*paymentIntent\.amount_received !== payment\.amount[\s\S]*paymentIntent\.currency/,
    "booking recovery should validate exact provider amount and currency before changing Payment state"
  )
  assert.match(
    webhook,
    /reservePaymentRefundAttempt\(tx,[\s\S]*PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK[\s\S]*executeBookingConfirmationRollback/,
    "unrecoverable succeeded booking charges should be durably reserved before Stripe execution"
  )
  const chargeHandler = webhook.slice(
    webhook.indexOf("async function handleChargeRefunded"),
    webhook.indexOf("async function handleAccountUpdate")
  )
  assert.doesNotMatch(chargeHandler, /booking\.findFirst|booking\.update/)

  const migration = read("prisma/sql/add_payment_refund_ledger.sql")
  assert.match(migration, /ALTER TABLE public\."PaymentRefund" ENABLE ROW LEVEL SECURITY/)
  assert.match(
    migration,
    /REVOKE ALL PRIVILEGES ON TABLE public\."PaymentRefund" FROM anon, authenticated/
  )

  console.log("Payment refund service logic passed")
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

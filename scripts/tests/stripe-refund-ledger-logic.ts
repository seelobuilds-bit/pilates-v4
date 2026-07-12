import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type Stripe from "stripe"
import {
  assertPaymentRefundCapacity,
  assertPaymentRefundScopeMatches,
  buildLegacyPaymentRefundBaselineRow,
  buildBookingCancellationRefundOperationKey,
  buildStripeRefundIdempotencyKey,
  canTransitionPaymentRefundStatus,
  createStripeRefundForRuntime,
  derivePaymentRefundAggregate,
  LegacyPaymentRefundScopeMissingError,
  PAYMENT_REFUND_SOURCE_LEGACY_BASELINE,
  normalizeStripeRefundLifecycleStatus,
  requirePinnedPaymentRefundScope,
  resolvePaymentRefundStatusTransition,
  snapshotStripeRefundLifecycle,
  StripeRefundInvariantError,
} from "../../src/lib/stripe-refunds"
import {
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
  type StripeRuntime,
} from "../../src/lib/stripe-payment-processor"

const root = process.cwd()

async function main() {
  assert.equal(normalizeStripeRefundLifecycleStatus("pending"), "PENDING")
  assert.equal(normalizeStripeRefundLifecycleStatus("requires_action"), "REQUIRES_ACTION")
  assert.equal(normalizeStripeRefundLifecycleStatus("succeeded"), "SUCCEEDED")
  assert.equal(normalizeStripeRefundLifecycleStatus("failed"), "FAILED")
  assert.equal(normalizeStripeRefundLifecycleStatus("cancelled"), "CANCELED")
  assert.equal(
    normalizeStripeRefundLifecycleStatus("future_stripe_status"),
    "PENDING",
    "unknown Stripe states must reserve capacity rather than count as returned money"
  )

  assert.equal(canTransitionPaymentRefundStatus("REQUESTING", "PENDING"), true)
  assert.equal(canTransitionPaymentRefundStatus("PENDING", "SUCCEEDED"), true)
  assert.equal(canTransitionPaymentRefundStatus("REQUIRES_ACTION", "FAILED"), true)
  assert.equal(canTransitionPaymentRefundStatus("SUCCEEDED", "PENDING"), false)
  assert.equal(resolvePaymentRefundStatusTransition("FAILED", "PENDING"), "FAILED")

  const pendingAggregate = derivePaymentRefundAggregate(10_000, [
    { operationKey: "pending", attemptNumber: 1, amountMinor: 4_000, status: "PENDING" },
  ])
  assert.deepEqual(pendingAggregate, {
    paymentAmountMinor: 10_000,
    succeededAmountMinor: 0,
    inFlightAmountMinor: 4_000,
    failedAmountMinor: 0,
    canceledAmountMinor: 0,
    remainingUnreservedAmountMinor: 6_000,
    overCommittedAmountMinor: 0,
    paymentStatus: "SUCCEEDED",
  })

  const partialAggregate = derivePaymentRefundAggregate(10_000, [
    { operationKey: "succeeded", attemptNumber: 1, amountMinor: 5_000, status: "SUCCEEDED" },
    { operationKey: "requires-action", attemptNumber: 1, amountMinor: 2_000, status: "REQUIRES_ACTION" },
    { operationKey: "failed", attemptNumber: 1, amountMinor: 1_000, status: "FAILED" },
    { operationKey: "canceled", attemptNumber: 1, amountMinor: 500, status: "CANCELED" },
  ])
  assert.equal(partialAggregate.succeededAmountMinor, 5_000)
  assert.equal(partialAggregate.inFlightAmountMinor, 2_000)
  assert.equal(partialAggregate.failedAmountMinor, 1_000)
  assert.equal(partialAggregate.canceledAmountMinor, 500)
  assert.equal(partialAggregate.remainingUnreservedAmountMinor, 3_000)
  assert.equal(partialAggregate.paymentStatus, "PARTIALLY_REFUNDED")
  assert.doesNotThrow(() => assertPaymentRefundCapacity(partialAggregate, 3_000))
  assert.throws(
    () => assertPaymentRefundCapacity(partialAggregate, 3_001),
    /exceeds the unreserved payment amount/
  )

  const fullAggregate = derivePaymentRefundAggregate(10_000, [
    { operationKey: "first-half", attemptNumber: 1, amountMinor: 5_000, status: "SUCCEEDED" },
    { operationKey: "second-half", attemptNumber: 1, amountMinor: 5_000, status: "SUCCEEDED" },
  ])
  assert.equal(fullAggregate.paymentStatus, "REFUNDED")
  assert.equal(fullAggregate.succeededAmountMinor, 10_000)
  const legacyBaseline = buildLegacyPaymentRefundBaselineRow(2_500)
  assert.equal(legacyBaseline.source, PAYMENT_REFUND_SOURCE_LEGACY_BASELINE)
  assert.equal(
    derivePaymentRefundAggregate(10_000, [legacyBaseline]).remainingUnreservedAmountMinor,
    7_500,
    "historical refundedAmount must reserve capacity before a new ledger refund"
  )
  assert.throws(
    () =>
      derivePaymentRefundAggregate(10_000, [
        { operationKey: "same-operation", attemptNumber: 1, amountMinor: 5_000, status: "SUCCEEDED" },
        { operationKey: "same-operation", attemptNumber: 1, amountMinor: 5_000, status: "SUCCEEDED" },
      ]),
    /Duplicate refund operation attempt/,
    "an idempotent replay must resolve one ledger row rather than be added twice"
  )
  const recoveredAttemptAggregate = derivePaymentRefundAggregate(10_000, [
    { operationKey: "recovered-operation", attemptNumber: 1, amountMinor: 5_000, status: "FAILED" },
    { operationKey: "recovered-operation", attemptNumber: 2, amountMinor: 5_000, status: "PENDING" },
  ])
  assert.equal(recoveredAttemptAggregate.failedAmountMinor, 5_000)
  assert.equal(recoveredAttemptAggregate.inFlightAmountMinor, 5_000)
  assert.throws(
    () =>
      derivePaymentRefundAggregate(10_000, [
        { operationKey: "double-success", attemptNumber: 1, amountMinor: 2_500, status: "SUCCEEDED" },
        { operationKey: "double-success", attemptNumber: 2, amountMinor: 2_500, status: "SUCCEEDED" },
      ]),
    /Multiple succeeded refund attempts/,
    "only one Stripe attempt may succeed for one logical refund operation"
  )

  const operationKey = buildBookingCancellationRefundOperationKey(
    "booking_123",
    "late:50-percent:v1"
  )
  assert.equal(
    operationKey,
    buildBookingCancellationRefundOperationKey("booking_123", "late:50-percent:v1")
  )
  assert.doesNotMatch(operationKey, /mobile|web/)
  assert.notEqual(
    operationKey,
    buildBookingCancellationRefundOperationKey("booking_123", "free:100-percent:v1")
  )
  const idempotencyKey = buildStripeRefundIdempotencyKey("payment_123", operationKey, 1)
  assert.equal(idempotencyKey, buildStripeRefundIdempotencyKey("payment_123", operationKey, 1))
  assert.notEqual(idempotencyKey, buildStripeRefundIdempotencyKey("payment_123", operationKey, 2))
  assert.match(idempotencyKey, /^refund:payment_123:1:[a-f0-9]{32}$/)

  assert.deepEqual(
    requirePinnedPaymentRefundScope({
      stripeProcessor: "PRIMARY",
      stripeConnectedAccountId: "acct_primary",
    }),
    { processor: STRIPE_PROCESSOR_PRIMARY, accountScopeId: "acct_primary" }
  )
  assert.deepEqual(
    requirePinnedPaymentRefundScope({
      stripeProcessor: "BACKUP",
      stripeConnectedAccountId: "acct_backup",
    }),
    { processor: STRIPE_PROCESSOR_BACKUP, accountScopeId: "acct_backup" }
  )
  assert.throws(
    () =>
      requirePinnedPaymentRefundScope({
        stripeProcessor: "PRIMARY",
        stripeConnectedAccountId: null,
      }),
    (error) =>
      error instanceof LegacyPaymentRefundScopeMissingError &&
      error.code === "LEGACY_PAYMENT_SCOPE_MISSING"
  )
  assert.throws(
    () =>
      assertPaymentRefundScopeMatches(
        { processor: STRIPE_PROCESSOR_PRIMARY, accountScopeId: "acct_primary" },
        { processor: STRIPE_PROCESSOR_BACKUP, accountScopeId: "acct_backup" }
      ),
    StripeRefundInvariantError
  )

  const now = new Date("2026-07-12T12:00:00.000Z")
  const pendingSnapshot = snapshotStripeRefundLifecycle(
    {
      id: "re_pending",
      amount: 5_000,
      currency: "GBP",
      status: "pending",
      pending_reason: "insufficient_funds",
    },
    now
  )
  assert.deepEqual(pendingSnapshot, {
    stripeRefundId: "re_pending",
    amountMinor: 5_000,
    currency: "gbp",
    status: "PENDING",
    pendingReason: "insufficient_funds",
    failureReason: null,
    completedAt: null,
  })

  const failedSnapshot = snapshotStripeRefundLifecycle(
    {
      id: "re_failed",
      amount: 5_000,
      currency: "eur",
      status: "failed",
    },
    now
  )
  assert.equal(failedSnapshot.status, "FAILED")
  assert.equal(failedSnapshot.failureReason, "unknown")
  assert.deepEqual(failedSnapshot.completedAt, now)
  assert.throws(
    () =>
      snapshotStripeRefundLifecycle(
        {
          id: "re_missing_currency",
          amount: 5_000,
          currency: "",
          status: "succeeded",
        },
        now
      ),
    /currency is invalid/,
    "missing provider currency must never be interpreted as USD"
  )

  const capturedCreateCalls: unknown[][] = []
  const fakeStripe = {
    refunds: {
      create: async (...args: unknown[]) => {
        capturedCreateCalls.push(args)
        return { id: "re_created" }
      },
    },
  } as unknown as Stripe
  const backupRuntime: StripeRuntime = {
    processor: STRIPE_PROCESSOR_BACKUP,
    stripe: fakeStripe,
    accountScopeId: "acct_backup",
    connectedAccountId: null,
    publishableKey: "pk_test_backup",
  }
  await createStripeRefundForRuntime({
    runtime: backupRuntime,
    paymentIntentId: "pi_test",
    amountMinor: 5_000,
    stripeIdempotencyKey: idempotencyKey,
  })
  assert.equal(capturedCreateCalls.length, 1)
  assert.deepEqual(capturedCreateCalls[0][0], {
    payment_intent: "pi_test",
    amount: 5_000,
  })
  assert.deepEqual(capturedCreateCalls[0][1], { idempotencyKey })

  const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8")
  assert.match(schema, /enum PaymentRefundStatus[\s\S]*REQUESTING[\s\S]*REQUIRES_ACTION[\s\S]*CANCELED/)
  assert.match(schema, /model PaymentRefund[\s\S]*operationKey\s+String[\s\S]*amountMinor\s+Int/)
  assert.match(schema, /attemptNumber\s+Int\s+@default\(1\)/)
  assert.match(schema, /model PaymentRefund[\s\S]*source\s+String[\s\S]*reason\s+String\?/)
  const refundModel = schema.slice(
    schema.indexOf("model PaymentRefund"),
    schema.indexOf("model StudioReportSnapshot")
  )
  assert.match(refundModel, /payment\s+Payment\s+@relation\([^\n]*onDelete: Restrict\)/)
  assert.match(refundModel, /studio\s+Studio\s+@relation\([^\n]*onDelete: Restrict\)/)
  assert.match(refundModel, /booking\s+Booking\?\s+@relation\([^\n]*onDelete: Restrict\)/)
  assert.match(schema, /@@unique\(\[paymentId, operationKey, attemptNumber\]\)/)
  assert.match(schema, /@@unique\(\[stripeProcessor, stripeAccountScopeId, stripeRefundId\]\)/)
  assert.match(schema, /refunds\s+PaymentRefund\[\]/)
  assert.match(schema, /cashPaidAmountMinor\s+Int\?/)
  assert.match(schema, /bookingCashAllocations\s+Json\?/)

  const migration = readFileSync(
    join(root, "prisma/sql/add_payment_refund_ledger.sql"),
    "utf8"
  )
  assert.match(migration, /SET LOCAL lock_timeout = '5s'/)
  assert.match(migration, /CREATE TABLE IF NOT EXISTS "PaymentRefund"/)
  assert.ok(
    migration.indexOf('CREATE TABLE IF NOT EXISTS "PaymentRefund"') <
      migration.indexOf("confdeltype <> 'r'"),
    "foreign-key reconciliation must run only after PaymentRefund exists"
  )
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "cashPaidAmountMinor" INTEGER/)
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "bookingCashAllocations" JSONB/)
  assert.match(migration, /Booking_cashPaidAmountMinor_check/)
  assert.doesNotMatch(
    migration,
    /VALIDATE CONSTRAINT "Booking_cashPaidAmountMinor_check"/,
    "the live rollout must not scan the existing Booking table"
  )
  assert.match(
    migration,
    /FOREIGN KEY \("paymentId"\) REFERENCES "Payment"\("id"\)\s+ON DELETE RESTRICT/
  )
  assert.match(
    migration,
    /FOREIGN KEY \("studioId"\) REFERENCES "Studio"\("id"\)\s+ON DELETE RESTRICT/
  )
  assert.match(
    migration,
    /FOREIGN KEY \("bookingId"\) REFERENCES "Booking"\("id"\)\s+ON DELETE RESTRICT/
  )
  assert.equal(
    (migration.match(/confdeltype <> 'r'/g) || []).length,
    3,
    "all three audit-retention foreign keys must repair older delete actions"
  )
  assert.match(migration, /CHECK \("stripeProcessor" IN \('PRIMARY', 'BACKUP'\)\) NOT VALID/)
  assert.match(migration, /"amountMinor" > 0/)
  assert.match(
    migration,
    /"status" = 'SUCCEEDED'[\s\S]*"source" = 'LEGACY_BASELINE'[\s\S]*"stripeRefundId" IS NULL/
  )
  assert.match(
    migration,
    /"status" = 'SUCCEEDED'[\s\S]*"source" <> 'LEGACY_BASELINE'[\s\S]*stripeRefundId/
  )
  assert.match(migration, /PaymentRefund_paymentId_operationKey_attemptNumber_key/)
  assert.match(migration, /PaymentRefund_stripeIdempotencyKey_key/)
  assert.match(migration, /PaymentRefund_bookingId_idx/)
  assert.match(migration, /PaymentRefund_studioId_status_createdAt_idx/)
  assert.match(migration, /VALIDATE CONSTRAINT "PaymentRefund_paymentId_fkey"/)
  assert.match(migration, /VALIDATE CONSTRAINT "PaymentRefund_bookingId_fkey"/)
  assert.match(migration, /VALIDATE CONSTRAINT "PaymentRefund_studioId_fkey"/)
  assert.match(migration, /VALIDATE CONSTRAINT "PaymentRefund_lifecycle_check"/)
  assert.match(migration, /ALTER TABLE public\."PaymentRefund" ENABLE ROW LEVEL SECURITY/)
  assert.match(
    migration,
    /REVOKE ALL PRIVILEGES ON TABLE public\."PaymentRefund" FROM anon, authenticated/
  )
  assert.doesNotMatch(
    migration,
    /UPDATE\s+"Payment"|INSERT\s+INTO\s+"PaymentRefund"/i,
    "the additive foundation must not guess legacy refund amounts or account scopes"
  )

  console.log("Stripe refund ledger foundation passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

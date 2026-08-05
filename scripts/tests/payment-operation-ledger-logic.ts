import assert from "node:assert/strict"
import {
  PaymentOperationConflictError,
  assertPaymentOperationReplayMatches,
  buildPaymentOperationKey,
  buildProviderIdempotencyKey,
  canClaimPaymentOperation,
  classifyProviderWriteFailure,
  createPaymentOperationLease,
  createPaymentOperationReservation,
  fingerprintPaymentOperation,
  operationRetryDelayMs,
} from "../../src/lib/payments/payment-operations"

const left = fingerprintPaymentOperation({
  currency: "eur",
  amountMinor: 2500,
  metadata: { bookingId: "booking_1", studioId: "studio_1" },
})
const right = fingerprintPaymentOperation({
  metadata: { studioId: "studio_1", bookingId: "booking_1" },
  amountMinor: 2500,
  currency: "eur",
})
assert.equal(left, right)
assert.match(left, /^[a-f0-9]{64}$/)
assert.throws(
  () => fingerprintPaymentOperation({ amount: Number.NaN }),
  PaymentOperationConflictError
)

const operationKey = buildPaymentOperationKey({
  type: "CREATE_PAYMENT",
  studioId: "studio_1",
  resourceId: "payment_1",
  sequence: 1,
})
assert.equal(operationKey, "CREATE_PAYMENT:studio_1:payment_1:1")
assert.ok(buildProviderIdempotencyKey("x".repeat(300), 80).length <= 80)

const reservation = createPaymentOperationReservation({
  providerAccountId: "account_1",
  operationKey,
  request: { amountMinor: 2500, currency: "eur" },
})
assert.equal(reservation.providerAccountId, "account_1")
assert.doesNotThrow(() =>
  assertPaymentOperationReplayMatches(
    reservation.requestFingerprint,
    reservation.requestFingerprint
  )
)
assert.throws(
  () => assertPaymentOperationReplayMatches(reservation.requestFingerprint, "a".repeat(64)),
  PaymentOperationConflictError
)

const now = new Date("2026-08-04T12:00:00.000Z")
assert.equal(canClaimPaymentOperation({ status: "RESERVED", requestFingerprint: left }, now), true)
assert.equal(
  canClaimPaymentOperation(
    {
      status: "IN_PROGRESS",
      requestFingerprint: left,
      leaseExpiresAt: new Date("2026-08-04T11:59:00.000Z"),
    },
    now
  ),
  false,
  "an expired post-write lease must be reconciled, never reclaimed for a second provider write"
)
assert.equal(canClaimPaymentOperation({ status: "OUTCOME_UNKNOWN", requestFingerprint: left }, now), false)
assert.equal(
  canClaimPaymentOperation(
    {
      status: "RETRYABLE_FAILED",
      requestFingerprint: left,
      nextRetryAt: new Date("2026-08-04T12:01:00.000Z"),
    },
    now
  ),
  false
)
assert.deepEqual(createPaymentOperationLease({ workerId: "worker_1", now, leaseDurationMs: 5000 }), {
  leaseOwner: "worker_1",
  leaseExpiresAt: new Date("2026-08-04T12:00:05.000Z"),
  lastAttemptAt: now,
})
assert.equal(operationRetryDelayMs(1), 1000)
assert.equal(operationRetryDelayMs(20), 15 * 60_000)

assert.equal(
  classifyProviderWriteFailure({
    providerConfirmedNoWrite: false,
    requestMayHaveReachedProvider: true,
    retryable: true,
  }),
  "OUTCOME_UNKNOWN"
)
assert.equal(
  classifyProviderWriteFailure({
    providerConfirmedNoWrite: true,
    requestMayHaveReachedProvider: false,
    retryable: true,
  }),
  "SAFE_TO_RETRY"
)

console.log("provider operation ledger logic passed")

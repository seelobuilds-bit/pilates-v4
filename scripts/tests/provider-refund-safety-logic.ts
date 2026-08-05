import assert from "node:assert/strict"
import {
  assessProviderNeutralPartialRefund,
  assertProviderRefundResultIdentity,
  bookingCancellationRefundOperationConflict,
  normalizeProviderRefundWebhookStatus,
} from "../../src/lib/payments/provider-refund-safety"

assert.deepEqual(
  assessProviderNeutralPartialRefund({
    paymentAmountMinor: 10_000,
    succeededAmountMinor: 0,
    inFlightAmountMinor: 0,
    requestedAmountMinor: 10_000,
    linkedCreditGrantCount: 10,
    bookingId: null,
    bookingCashAllocationMinor: null,
  }),
  { allowed: true, reason: null }
)
assert.equal(
  assessProviderNeutralPartialRefund({
    paymentAmountMinor: 10_000,
    succeededAmountMinor: 0,
    inFlightAmountMinor: 0,
    requestedAmountMinor: 5_000,
    linkedCreditGrantCount: 1,
    bookingId: null,
    bookingCashAllocationMinor: null,
  }).reason,
  "CREDIT_ENTITLEMENT_ALLOCATION_REQUIRED"
)
assert.equal(
  assessProviderNeutralPartialRefund({
    paymentAmountMinor: 10_000,
    succeededAmountMinor: 0,
    inFlightAmountMinor: 0,
    requestedAmountMinor: 2_500,
    linkedCreditGrantCount: 1,
    bookingId: "booking_1",
    bookingCashAllocationMinor: 2_500,
  }).allowed,
  true
)
assert.equal(
  assessProviderNeutralPartialRefund({
    paymentAmountMinor: 10_000,
    succeededAmountMinor: 0,
    inFlightAmountMinor: 0,
    requestedAmountMinor: 2_500,
    linkedCreditGrantCount: 1,
    bookingId: "booking_1",
    bookingCashAllocationMinor: 2_000,
  }).reason,
  "BOOKING_CASH_ALLOCATION_MISMATCH"
)

const bookingRefundAttempts = [
  {
    source: "BOOKING_CANCELLATION",
    bookingId: "booking_a",
    operationKey: "cancel:booking_a:first",
  },
]
assert.equal(
  bookingCancellationRefundOperationConflict({
    source: "BOOKING_CANCELLATION",
    bookingId: "booking_a",
    operationKey: "cancel:booking_a:first",
    priorAttempts: bookingRefundAttempts,
  }),
  null,
  "same-key retries remain idempotent"
)
assert.equal(
  bookingCancellationRefundOperationConflict({
    source: "BOOKING_CANCELLATION",
    bookingId: "booking_a",
    operationKey: "cancel:booking_a:second",
    priorAttempts: bookingRefundAttempts,
  }),
  "cancel:booking_a:first",
  "the first operation key permanently owns this booking refund"
)
assert.equal(
  bookingCancellationRefundOperationConflict({
    source: "BOOKING_CANCELLATION",
    bookingId: "booking_b",
    operationKey: "cancel:booking_b:first",
    priorAttempts: bookingRefundAttempts,
  }),
  null,
  "another booking on the shared payment remains refundable"
)

const result = {
  provider: "MOLLIE",
  accountScopeId: "org_1",
  providerRefundId: "re_1",
  providerPaymentId: "tr_1",
  status: "SUCCEEDED",
  amountMinor: 2500,
  currency: "EUR",
} as const
assert.equal(
  assertProviderRefundResultIdentity({
    result,
    provider: "MOLLIE",
    accountScopeId: "org_1",
    providerPaymentId: "tr_1",
    amountMinor: 2500,
    currency: "eur",
  }),
  result
)
assert.throws(
  () =>
    assertProviderRefundResultIdentity({
      result: { ...result, amountMinor: 2400 },
      provider: "MOLLIE",
      accountScopeId: "org_1",
      providerPaymentId: "tr_1",
      amountMinor: 2500,
      currency: "eur",
    }),
  /does not match/
)

assert.equal(normalizeProviderRefundWebhookStatus("succeeded"), "SUCCEEDED")
assert.equal(normalizeProviderRefundWebhookStatus("refund_approved"), "SUCCEEDED")
assert.equal(normalizeProviderRefundWebhookStatus("COMPLETED"), "SUCCEEDED")
assert.equal(normalizeProviderRefundWebhookStatus("refund-declined"), "FAILED")
assert.equal(normalizeProviderRefundWebhookStatus("CANCELLED"), "CANCELED")
assert.equal(normalizeProviderRefundWebhookStatus("refund.pending"), "PROCESSING")
assert.throws(
  () => normalizeProviderRefundWebhookStatus("mystery"),
  /REFUND_WEBHOOK_STATUS_UNSUPPORTED/
)

console.log("provider refund safety logic passed")

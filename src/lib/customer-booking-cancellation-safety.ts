const SAFELY_SETTLED_PAYMENT_STATUSES = new Set([
  "SUCCEEDED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
])

export function isPaymentSafelySettledForCancellation(
  status: string | null | undefined
) {
  return SAFELY_SETTLED_PAYMENT_STATUSES.has(String(status || "").trim())
}

export function hasCommittedUnmappedRefund(input: {
  refunds: ReadonlyArray<{
    status: string
    source: string
    bookingId: string | null
  }>
}) {
  return input.refunds.some(
    (refund) =>
      ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"].includes(
        refund.status
      ) &&
      refund.bookingId === null
  )
}

/**
 * A replacement credit is safe alongside refunds mapped to other bookings on
 * a shared payment. It is not safe when this booking was already refunded, an
 * external/unmapped refund consumed an unknown share, or the compatibility
 * Payment status says partially refunded without canonical ledger evidence.
 */
export function hasCustomerCancellationCreditRefundConflict(input: {
  bookingId: string
  paymentStatus: string
  refunds: ReadonlyArray<{
    status: string
    source: string
    bookingId: string | null
  }>
}) {
  const committed = input.refunds.filter((refund) =>
    ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"].includes(
      refund.status
    )
  )
  if (
    (input.paymentStatus === "PARTIALLY_REFUNDED" ||
      input.paymentStatus === "REFUNDED") &&
    committed.length === 0
  ) {
    return true
  }

  return committed.some(
    (refund) =>
      refund.source !== "BOOKING_CANCELLATION" ||
      refund.bookingId === null ||
      refund.bookingId === input.bookingId
  )
}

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

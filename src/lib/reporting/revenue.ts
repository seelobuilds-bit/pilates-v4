const CASH_REVENUE_PAYMENT_STATUSES = new Set(["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"])

export type BookingRevenuePaymentEvidence = {
  status?: string | null
} | null | undefined

export function hasBookingCashRevenueEvidence(payment: BookingRevenuePaymentEvidence) {
  return CASH_REVENUE_PAYMENT_STATUSES.has(payment?.status || "")
}

export function resolveBookingRevenue(
  paidAmount: number | null | undefined,
  _fallbackPrice: number | null | undefined,
  payment?: BookingRevenuePaymentEvidence
) {
  if (!hasBookingCashRevenueEvidence(payment)) return 0
  return Math.max(0, paidAmount ?? 0)
}

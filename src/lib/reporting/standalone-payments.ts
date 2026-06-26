import { toMajorCurrencyAmount } from "../currency-minor-units"
import type { RevenueRefundMode } from "./store-revenue"

export type StandaloneReportPayment = {
  id: string
  amount: number
  currency: string
  status: string
  refundedAmount: number | null
  description: string | null
  createdAt: Date
  locationName?: string | null
  categoryName?: string | null
  stripeConnectedAccountId?: string | null
}

export function standalonePaymentRevenue(payment: StandaloneReportPayment, refundMode: RevenueRefundMode) {
  if (payment.status === "FAILED" || payment.status === "PENDING" || payment.status === "PROCESSING") return 0
  const gross = toMajorCurrencyAmount(payment.amount, payment.currency)
  if (refundMode === "gross") return gross
  if (payment.status === "REFUNDED") return 0
  return Math.max(0, gross - (payment.refundedAmount ? toMajorCurrencyAmount(payment.refundedAmount, payment.currency) : 0))
}

export function standalonePaymentDate(payment: StandaloneReportPayment) {
  return new Date(payment.createdAt)
}

export function standalonePaymentLabel(payment: StandaloneReportPayment) {
  return payment.description?.replace(/^LegitFit\s+/i, "") || "Standalone payment"
}

export function standalonePaymentLocation(payment: StandaloneReportPayment) {
  return payment.locationName || "Payments"
}

export function standalonePaymentCategory(payment: StandaloneReportPayment) {
  return payment.categoryName || standalonePaymentLabel(payment)
}

import { toMajorCurrencyAmount } from "../currency-minor-units"
import type { RevenueRefundMode } from "./store-revenue"

export type StandaloneReportPayment = {
  id: string
  amount: number
  currency: string
  status: string
  refundedAmount: number | null
  refunds?: Array<{
    amountMinor: number
    status: string
  }>
  description: string | null
  createdAt: Date
}

function standalonePaymentRefundedAmountMajor(
  payment: StandaloneReportPayment,
  gross: number
) {
  if (payment.refunds && payment.refunds.length > 0) {
    let succeededMinor = 0
    for (const refund of payment.refunds) {
      if (refund.status !== "SUCCEEDED") continue
      if (!Number.isSafeInteger(refund.amountMinor) || refund.amountMinor < 0) {
        return gross
      }
      succeededMinor += refund.amountMinor
      if (!Number.isSafeInteger(succeededMinor)) return gross
    }
    return Math.min(
      gross,
      toMajorCurrencyAmount(succeededMinor, payment.currency)
    )
  }

  const raw = Number(payment.refundedAmount || 0)
  if (raw === 0) return 0
  if (!Number.isFinite(raw) || raw < 0) return gross

  // Current writes store this compatibility field in major units. Historic
  // imports sometimes stored minor units, so use that interpretation only when
  // treating the raw value as major units would exceed the whole payment.
  if (raw <= gross) return raw
  if (Number.isSafeInteger(raw) && raw <= payment.amount) {
    return toMajorCurrencyAmount(raw, payment.currency)
  }

  // Unknown or over-large legacy evidence must never make reported net revenue
  // negative or accidentally reopen revenue that may already be refunded.
  return gross
}

export function standalonePaymentRevenue(payment: StandaloneReportPayment, refundMode: RevenueRefundMode) {
  if (payment.status === "FAILED" || payment.status === "PENDING" || payment.status === "PROCESSING") return 0
  const gross = toMajorCurrencyAmount(payment.amount, payment.currency)
  if (refundMode === "gross") return gross
  if (payment.status === "REFUNDED") return 0
  return Math.max(0, gross - standalonePaymentRefundedAmountMajor(payment, gross))
}

export function standalonePaymentDate(payment: StandaloneReportPayment) {
  return new Date(payment.createdAt)
}

export function standalonePaymentLabel(payment: StandaloneReportPayment) {
  return payment.description?.replace(/^LegitFit\s+/i, "") || "Standalone payment"
}

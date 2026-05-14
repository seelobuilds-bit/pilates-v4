import { isNonRefundableCancellation } from "../cancellation-policy"
import { roundCurrency, roundTo } from "./metrics"

export type NonRefundableCancellationBookingLike = {
  cancellationReason: string | null
  paidAmount: number | null
  payment?: {
    refundedAmount?: number | null
  } | null
}

export function isReportableNonRefundableCancellation(
  booking: NonRefundableCancellationBookingLike
) {
  return (
    isNonRefundableCancellation(booking.cancellationReason) &&
    ((booking.payment?.refundedAmount ?? 0) <= 0)
  )
}

export function nonRefundableCancellationRevenueKept(
  booking: NonRefundableCancellationBookingLike
) {
  return booking.paidAmount || 0
}

export function buildNonRefundableCancellationReportMetrics<
  TBooking extends NonRefundableCancellationBookingLike,
>(args: {
  cancelledBookingsInPeriod: TBooking[]
  totalCapacity: number
}) {
  const rows = args.cancelledBookingsInPeriod.filter(isReportableNonRefundableCancellation)
  const revenueKept = rows.reduce(
    (sum, booking) => sum + nonRefundableCancellationRevenueKept(booking),
    0
  )

  return {
    rows,
    count: rows.length,
    revenueKept: roundCurrency(revenueKept),
    cancellationFillRate:
      args.totalCapacity > 0 ? roundTo((rows.length / args.totalCapacity) * 100, 1) : 0,
  }
}

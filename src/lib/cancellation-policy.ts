export const DEFAULT_FREE_CANCELLATION_WINDOW_HOURS = 24
export const DEFAULT_NON_REFUNDABLE_CANCELLATION_HOURS = 12

export type CancellationPolicyType = "FREE" | "LATE" | "NO_REFUND"
export type CancellationRefundStatus =
  | "NONE"
  | "PROCESSED"
  | "ALREADY_REFUNDED"
  | "CREDIT_RESTORED"
  | "CREDIT_FORFEITED"

export function getNonRefundableCancellationHours(
  value: number | null | undefined
) {
  if (!Number.isFinite(value) || !value) {
    return DEFAULT_NON_REFUNDABLE_CANCELLATION_HOURS
  }

  return Math.min(72, Math.max(1, Math.round(value)))
}

export function resolveCancellationPolicy(hoursUntilClass: number, nonRefundableCancellationHours: number) {
  if (hoursUntilClass >= DEFAULT_FREE_CANCELLATION_WINDOW_HOURS) {
    return {
      type: "FREE" as CancellationPolicyType,
      refundMultiplier: 1,
      lateFeePercent: 0,
    }
  }

  if (hoursUntilClass >= nonRefundableCancellationHours) {
    return {
      type: "LATE" as CancellationPolicyType,
      refundMultiplier: 0.5,
      lateFeePercent: 50,
    }
  }

  return {
    type: "NO_REFUND" as CancellationPolicyType,
    refundMultiplier: 0,
    lateFeePercent: 100,
  }
}

export function resolveBookingCancellationOutcome(params: {
  hoursUntilClass: number
  nonRefundableCancellationHours: number
  paidAmount: number | null | undefined
  isCreditBooking: boolean
  formattedRefundAmount?: string
}) {
  const policy = resolveCancellationPolicy(params.hoursUntilClass, params.nonRefundableCancellationHours)
  const paidAmount = params.paidAmount || 0
  let refundAmount = paidAmount * policy.refundMultiplier
  const hasCollectedPayment = paidAmount > 0
  let refundStatus: CancellationRefundStatus = "NONE"
  let shouldRestoreCredit = false
  let message = ""

  if (policy.type === "FREE") {
    message = hasCollectedPayment
      ? "Booking cancelled successfully. Full refund will be processed."
      : "Booking cancelled successfully. No payment was collected for this booking."
  } else if (policy.type === "LATE") {
    message = hasCollectedPayment
      ? `Late cancellation. A 50% cancellation fee applies. You will be refunded ${
          params.formattedRefundAmount || refundAmount.toFixed(2)
        }.`
      : "Late cancellation. A 50% cancellation fee applies, but no payment was collected for this booking."
  } else {
    refundAmount = 0
    message = hasCollectedPayment
      ? `Cancellation within ${params.nonRefundableCancellationHours} hours of class. No refund available.`
      : `Cancellation within ${params.nonRefundableCancellationHours} hours of class. No payment was collected for this booking.`
  }

  if (params.isCreditBooking) {
    refundAmount = 0
    if (policy.type === "FREE") {
      shouldRestoreCredit = true
      refundStatus = "CREDIT_RESTORED"
      message = "Booking cancelled successfully. Your class credit has been restored."
    } else {
      refundStatus = "CREDIT_FORFEITED"
      message =
        policy.type === "LATE"
          ? "Late cancellation. The class credit used for this booking will not be restored."
          : `Cancellation within ${params.nonRefundableCancellationHours} hours of class. The class credit used for this booking will not be restored.`
    }
  }

  return {
    cancellationType: policy.type,
    refundAmount,
    refundStatus,
    lateFeePercent: policy.lateFeePercent,
    shouldRestoreCredit,
    message,
  }
}

export function isNonRefundableCancellation(cancellationReason: string | null | undefined) {
  return typeof cancellationReason === "string" && cancellationReason.includes("(NO_REFUND)")
}

export const DEFAULT_FREE_CANCELLATION_WINDOW_HOURS = 24
export const DEFAULT_NON_REFUNDABLE_CANCELLATION_HOURS = 12

export type CancellationPolicyType = "FREE" | "LATE" | "NO_REFUND"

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

export function isNonRefundableCancellation(cancellationReason: string | null | undefined) {
  return typeof cancellationReason === "string" && cancellationReason.includes("(NO_REFUND)")
}

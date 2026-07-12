export const DEFAULT_NON_REFUNDABLE_CANCELLATION_HOURS = 12

export type CancellationPolicyType = "FREE" | "LATE" | "NO_REFUND"
export type CancellationRefundStatus =
  | "NONE"
  | "PROCESSED"
  | "PENDING"
  | "ALREADY_REFUNDED"
  | "CREDIT_RESTORED"
  | "CREDIT_FORFEITED"

export type BookingFundingLedgerEntry = {
  delta: number
  reason: string
}

export type BookingFundingKind =
  | "CREDIT_DEBIT"
  | "FUTURE_CREDIT_RESERVATION"
  | "DIRECT_PAYMENT"
  | "LEGACY_IMPORTED_CREDIT"
  | "UNTRACKED"

/**
 * Classify how a booking was funded from its ledger evidence first.
 *
 * A Payment row can represent the purchase that supplied a pack or membership
 * credit, so its presence must not turn a ledger-backed credit booking into a
 * direct-card booking.
 */
export function classifyBookingFunding(input: {
  paymentId?: string | null
  hasPaymentRecord?: boolean
  paidAmount?: number | null
  creditLedger?: readonly BookingFundingLedgerEntry[] | null
}) {
  const creditLedger = input.creditLedger || []
  const hasSpentCreditLedger = creditLedger.some((entry) => entry.delta < 0)
  const hasFutureCreditReservation = creditLedger.some(
    (entry) => entry.reason === "membership_future_booking"
  )
  const hasSettledFutureCreditReservation = creditLedger.some(
    (entry) => entry.reason === "membership_future_booking_settled"
  )
  const isUnsettledFutureCreditReservation =
    hasFutureCreditReservation && !hasSettledFutureCreditReservation
  const hasLinkedPayment = Boolean(input.paymentId) || input.hasPaymentRecord === true
  const hasPaidAmount = (input.paidAmount || 0) > 0

  const kind: BookingFundingKind = hasSpentCreditLedger
    ? "CREDIT_DEBIT"
    : isUnsettledFutureCreditReservation
      ? "FUTURE_CREDIT_RESERVATION"
      : hasLinkedPayment
        ? "DIRECT_PAYMENT"
        : hasPaidAmount
          ? "LEGACY_IMPORTED_CREDIT"
          : "UNTRACKED"

  return {
    kind,
    hasLinkedPayment,
    hasSpentCreditLedger,
    hasFutureCreditReservation,
    hasSettledFutureCreditReservation,
    isUnsettledFutureCreditReservation,
    isCreditFundedBooking:
      hasSpentCreditLedger ||
      isUnsettledFutureCreditReservation ||
      kind === "LEGACY_IMPORTED_CREDIT",
  }
}

export function getNonRefundableCancellationHours(
  value: number | null | undefined
) {
  if (!Number.isFinite(value) || !value) {
    return DEFAULT_NON_REFUNDABLE_CANCELLATION_HOURS
  }

  return Math.min(72, Math.max(1, Math.round(value)))
}

export function resolveCancellationPolicy(hoursUntilClass: number, nonRefundableCancellationHours: number) {
  if (hoursUntilClass >= nonRefundableCancellationHours) {
    return {
      type: "FREE" as CancellationPolicyType,
      refundMultiplier: 1,
      lateFeePercent: 0,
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
  preview?: boolean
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

  if (params.preview) {
    if (params.isCreditBooking) {
      message =
        policy.type === "FREE"
          ? "If you cancel this booking, your class credit will be restored."
          : policy.type === "LATE"
            ? "If you cancel this booking, the class credit used for it will not be restored."
            : `If you cancel within ${params.nonRefundableCancellationHours} hours of class, the class credit used for this booking will not be restored.`
    } else if (policy.type === "FREE") {
      message = hasCollectedPayment
        ? "If you cancel this booking, a full refund will be processed."
        : "If you cancel this booking, no payment will need to be refunded."
    } else if (policy.type === "LATE") {
      message = hasCollectedPayment
        ? `If you cancel this booking, a 50% cancellation fee will apply and you will be refunded ${
            params.formattedRefundAmount || refundAmount.toFixed(2)
          }.`
        : "If you cancel this booking, a 50% cancellation fee will apply, but no payment will need to be refunded."
    } else {
      message = hasCollectedPayment
        ? `If you cancel within ${params.nonRefundableCancellationHours} hours of class, no refund will be available.`
        : `If you cancel within ${params.nonRefundableCancellationHours} hours of class, no payment will need to be refunded.`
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

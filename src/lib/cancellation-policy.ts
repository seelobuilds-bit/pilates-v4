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

export const MAX_EVENT_CANCELLATION_HOURS = 720

/**
 * The cut-off for one class. Events (retreats, workshops) can have their own, usually longer,
 * window set per studio; 0 or unset means events use the studio's normal window.
 */
export function getClassCancellationHours(input: {
  nonRefundableCancellationHours: number | null | undefined
  eventCancellationHours: number | null | undefined
  isEvent: boolean
}) {
  const eventHours = Math.round(Number(input.eventCancellationHours) || 0)
  if (input.isEvent && eventHours >= 1) return Math.min(MAX_EVENT_CANCELLATION_HOURS, eventHours)
  return getNonRefundableCancellationHours(input.nonRefundableCancellationHours)
}

/** "12 hours", or "7 days" for the longer whole-day windows only events can have. */
export function describeCancellationWindow(hours: number) {
  return hours > 72 && hours % 24 === 0 ? `${hours / 24} days` : `${hours} hours`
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
  hasDirectPayment?: boolean
  preview?: boolean
  isEvent?: boolean
}) {
  const policy = resolveCancellationPolicy(params.hoursUntilClass, params.nonRefundableCancellationHours)
  const paidAmount = params.paidAmount || 0
  const refundAmount = 0
  const hasCollectedPayment = paidAmount > 0 || params.hasDirectPayment === true
  let refundStatus: CancellationRefundStatus = "NONE"
  let shouldRestoreCredit = false
  let message = ""
  const cutOff = `${describeCancellationWindow(params.nonRefundableCancellationHours)} of ${params.isEvent ? "the event" : "class"}`

  // Returning account credit instead of cash does not bypass the studio's cutoff.
  if ((params.isCreditBooking || hasCollectedPayment) && policy.type !== "FREE") {
    refundStatus = params.isCreditBooking ? "CREDIT_FORFEITED" : "NONE"
    message = params.preview
      ? params.isCreditBooking
        ? `If you cancel within ${cutOff}, the class credit used for this booking will not be returned.`
        : `If you cancel within ${cutOff}, no class credit or cash refund will be issued.`
      : params.isCreditBooking
        ? `Booking cancelled within ${cutOff}. The class credit used for this booking will not be returned.`
        : `Booking cancelled within ${cutOff}. No class credit or cash refund will be issued.`
  } else if (params.isCreditBooking || hasCollectedPayment) {
    shouldRestoreCredit = true
    refundStatus = "CREDIT_RESTORED"
    message = params.preview
      ? params.isCreditBooking
        ? "If you cancel this booking, your class credit will be returned to your account."
        : "If you cancel this booking, one class credit will be added to your account instead of a cash refund."
      : params.isCreditBooking
        ? "Booking cancelled successfully. Your class credit has been returned to your account."
        : "Booking cancelled successfully. One class credit has been added to your account instead of a cash refund."
  } else {
    message = params.preview
      ? "If you cancel this booking, no payment or class credit will need to be returned."
      : "Booking cancelled successfully. No payment or class credit was used for this booking."
  }

  return {
    cancellationType: policy.type,
    refundAmount,
    refundStatus,
    lateFeePercent: shouldRestoreCredit ? 0 : policy.lateFeePercent,
    shouldRestoreCredit,
    message,
  }
}

export function isNonRefundableCancellation(cancellationReason: string | null | undefined) {
  return typeof cancellationReason === "string" && cancellationReason.includes("(NO_REFUND)")
}

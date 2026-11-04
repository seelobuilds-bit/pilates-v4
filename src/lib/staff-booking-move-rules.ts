import type { BookingStatus } from "@prisma/client"
import { classifyBookingFunding } from "./cancellation-policy"
import { classEventSettingsFromConfig } from "./class-event-settings"

// The checks made before an instructor or staff member moves a client to another class.
// No database here, so they are tested without one (scripts/tests/instructor-cancel-move-logic.ts).

const MOVABLE_BOOKING_STATUSES: BookingStatus[] = ["CONFIRMED"]

/** Why this booking cannot be moved, or null when it can. Nothing is changed. */
export function bookingMoveBlocker(booking: {
  status: BookingStatus
  paymentId: string | null
  paidAmount: number | null
  bookingGroupId: string | null
  groupSize: number
  hasPaymentRecord: boolean
  creditLedger: readonly { delta: number; reason: string }[]
  classStartsAt: Date
  now?: Date
}): string | null {
  const now = booking.now || new Date()
  if (!MOVABLE_BOOKING_STATUSES.includes(booking.status)) {
    return "Only a booked place that has not been checked in can be moved."
  }
  if (booking.classStartsAt <= now) return "This class has already started, so the booking can't be moved."
  if (booking.bookingGroupId && booking.groupSize > 1) {
    return "This is one of several places booked together. Ask the studio to move a group booking."
  }
  const funding = classifyBookingFunding({
    paymentId: booking.paymentId,
    hasPaymentRecord: booking.hasPaymentRecord,
    paidAmount: booking.paidAmount,
    creditLedger: booking.creditLedger,
  })
  if (funding.isUnsettledFutureCreditReservation) {
    return "This booking is waiting on the client's next membership payment. Ask the studio to move it."
  }
  if (!funding.hasSpentCreditLedger) {
    return funding.hasLinkedPayment
      ? "This place was paid for by card, not with a credit. Ask the studio to move it so the payment stays with it."
      : "This place wasn't paid with a credit. Ask the studio to move it."
  }
  return null
}

export function moveTargetProblem(target: {
  startTime: Date
  capacity: number
  bookedCount: number
  clientAlreadyBooked: boolean
  bookingFlowConfig: unknown
  differentLocation: boolean
  locationScopedCredits: boolean
  now?: Date
}): string | null {
  const now = target.now || new Date()
  if (target.startTime <= now) return "That class has already started."
  if (target.clientAlreadyBooked) return "They are already booked into that class."
  if (target.bookedCount >= target.capacity) return "That class is full."
  const event = classEventSettingsFromConfig(target.bookingFlowConfig)
  if (event.isEvent && !event.creditsCanPay) return "Class credits can't pay for that event."
  if (target.differentLocation && target.locationScopedCredits) {
    return "This studio's credits belong to one location, so they can only move to a class at the same location."
  }
  return null
}

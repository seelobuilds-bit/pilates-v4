import { ClientCreditGrantKind, type BookingStatus } from "@prisma/client"
import { db } from "@/lib/db"
import { lockClassSession } from "@/lib/db-locks"
import { scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
import { grantClientCredits, hasRestorableCreditForUntrackedBooking } from "@/lib/location-scoped-credits"

const CANCELLABLE_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

type StaffCancelBookingInput = {
  studioId: string
  actorUserId: string
  classSessionId: string
  bookingId: string
  allowedTeacherId?: string
  source: "studio_schedule" | "teacher_schedule"
}

type StaffCancelBookingResult =
  | {
      kind: "CANCELLED"
      restoredCredit: boolean
      bookingId: string
      clientId: string
    }
  | {
      kind:
        | "BOOKING_NOT_FOUND"
        | "PAST_CLASS"
        | "ALREADY_CANCELLED"
      message?: string
    }

export async function cancelStaffClassBooking(input: StaffCancelBookingInput): Promise<StaffCancelBookingResult> {
  const studio = await db.studio.findUnique({
    where: { id: input.studioId },
    select: {
      id: true,
      locationScopedCreditsEnabled: true,
    },
  })

  if (!studio) {
    return { kind: "BOOKING_NOT_FOUND", message: "Booking not found" }
  }

  const booking = await db.booking.findFirst({
    where: {
      id: input.bookingId,
      studioId: input.studioId,
      classSessionId: input.classSessionId,
      ...(input.allowedTeacherId ? { classSession: { teacherId: input.allowedTeacherId } } : {}),
    },
    include: {
      payment: true,
      creditLedger: {
        where: {
          OR: [
            { delta: { lt: 0 } },
            { reason: "membership_future_booking" },
          ],
        },
        select: { id: true, delta: true, reason: true },
      },
      classSession: {
        include: {
          location: true,
        },
      },
    },
  })

  if (!booking) {
    return { kind: "BOOKING_NOT_FOUND", message: "Booking not found" }
  }

  if (booking.status === "CANCELLED") {
    return {
      kind: "CANCELLED",
      restoredCredit: false,
      bookingId: booking.id,
      clientId: booking.clientId,
    }
  }

  if (!CANCELLABLE_BOOKING_STATUSES.includes(booking.status)) {
    return { kind: "BOOKING_NOT_FOUND", message: "Booking not found" }
  }

  if (booking.classSession.startTime < new Date()) {
    return { kind: "PAST_CLASS", message: "Cannot cancel a booking for a class that has already started" }
  }

  const hasSpentCreditLedger = booking.creditLedger.some((entry) => entry.delta < 0)
  const hasFutureReservation = booking.creditLedger.some((entry) => entry.reason === "membership_future_booking")
  const hasSettledFutureReservation = booking.creditLedger.some((entry) => entry.reason === "membership_future_booking_settled")
  const isUnsettledFutureReservation = hasFutureReservation && !hasSettledFutureReservation
  const isStaffCompBooking = booking.notes?.includes("Booked by staff without charge") === true
  const hasRestorableUntrackedCreditBooking =
    !booking.paymentId &&
    !booking.payment &&
    !hasSpentCreditLedger &&
    !isUnsettledFutureReservation &&
    !isStaffCompBooking &&
    (booking.paidAmount || 0) <= 0
      ? await hasRestorableCreditForUntrackedBooking(db, {
          studio,
          studioId: input.studioId,
          clientId: booking.clientId,
          locationId: booking.classSession.locationId,
          classStartTime: booking.classSession.startTime,
          bookingCreatedAt: booking.createdAt,
        })
      : false
  const shouldRestoreCredit =
    !isUnsettledFutureReservation &&
    !booking.paymentId &&
    !booking.payment &&
    (hasSpentCreditLedger || hasRestorableUntrackedCreditBooking)

  const cancellationReason = [
    "Staff removed client from class",
    `source=${input.source}`,
    `actorUserId=${input.actorUserId}`,
    shouldRestoreCredit ? "creditRestored=true" : null,
    booking.paymentId ? "paymentNotAutomaticallyRefunded=true" : null,
    isUnsettledFutureReservation ? "membershipFutureReservationReleased=true" : null,
  ]
    .filter(Boolean)
    .join("; ")

  await db.$transaction(async (tx) => {
    await lockClassSession(tx, booking.classSessionId)

    await tx.booking.update({
      where: { id: booking.id },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancellationReason,
        notes: booking.notes
          ? `${booking.notes}\n[${new Date().toISOString()}] ${cancellationReason}`
          : `[${new Date().toISOString()}] ${cancellationReason}`,
      },
    })

    if (shouldRestoreCredit) {
      await grantClientCredits(tx, {
        studio,
        studioId: input.studioId,
        clientId: booking.clientId,
        locationId: booking.classSession.locationId,
        amount: 1,
        ledger: {
          reason: "staff_booking_cancellation_restore",
          source: input.source,
          bookingId: booking.id,
        },
        grant: {
          kind: ClientCreditGrantKind.REFUND,
          title: "Staff cancelled booking credit",
          startsAt: new Date(),
          expiresAt: null,
          metadata: {
            originalBookingId: booking.id,
            source: input.source,
          },
        },
      })
    }
  })

  void scheduleAutomationJobsForBookingCancelled(booking.id).catch((automationError) => {
    console.error("Failed to schedule staff cancellation automation jobs:", automationError)
  })

  return {
    kind: "CANCELLED",
    restoredCredit: shouldRestoreCredit,
    bookingId: booking.id,
    clientId: booking.clientId,
  }
}

export function staffCancelBookingErrorResponse(result: Exclude<StaffCancelBookingResult, { kind: "CANCELLED" }>) {
  const fallback = result.message || "Failed to cancel booking"
  const statusByKind: Partial<Record<typeof result.kind, number>> = {
    BOOKING_NOT_FOUND: 404,
    PAST_CLASS: 400,
    ALREADY_CANCELLED: 400,
  }
  const defaultMessages: Partial<Record<typeof result.kind, string>> = {
    BOOKING_NOT_FOUND: "Booking not found",
    PAST_CLASS: "Cannot cancel a booking for a class that has already started",
    ALREADY_CANCELLED: "Booking is already cancelled",
  }

  return {
    error: defaultMessages[result.kind] || fallback,
    status: statusByKind[result.kind] || 500,
  }
}

import { Prisma, type BookingStatus } from "@prisma/client"
import { db } from "@/lib/db"
import { lockClassSession } from "@/lib/db-locks"
import { scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
import { classifyBookingFunding } from "@/lib/cancellation-policy"
import { grantExpiredCreditReplacement } from "@/lib/expired-credit-replacement"
import {
  type CreditNotRestoredReason,
  reverseClientCreditDebitForBooking,
} from "@/lib/location-scoped-credits"
import { finalizeSucceededBookingCancellationRefund } from "@/lib/refunded-booking-cancellation"
import { releaseFreeClassPromotionForCancelledBooking } from "@/lib/promotions"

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
        | "REFUND_IN_PROGRESS"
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

  const transactionResult = await db.$transaction(async (tx) => {
    // Keep the lock order aligned with booking creation and whole-class
    // cancellation. The Booking row lock also serialises this path with client
    // cancellation and future-membership settlement.
    await lockClassSession(tx, input.classSessionId)
    await tx.$queryRaw(
      Prisma.sql`
        SELECT id
        FROM "Booking"
        WHERE id = ${input.bookingId}
          AND "studioId" = ${input.studioId}
          AND "classSessionId" = ${input.classSessionId}
        FOR UPDATE
      `
    )

    const booking = await tx.booking.findFirst({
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
        refunds: {
          where: {
            source: "BOOKING_CANCELLATION",
            status: {
              in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
            },
          },
          orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
          take: 1,
          select: { id: true, status: true },
        },
        classSession: {
          include: {
            location: true,
          },
        },
      },
    })

    if (!booking) {
      return {
        result: { kind: "BOOKING_NOT_FOUND", message: "Booking not found" } as const,
        newlyCancelled: false,
      }
    }

    if (booking.status === "CANCELLED") {
      return {
        result: {
          kind: "CANCELLED",
          restoredCredit: false,
          bookingId: booking.id,
          clientId: booking.clientId,
        } as const,
        newlyCancelled: false,
      }
    }

    if (!CANCELLABLE_BOOKING_STATUSES.includes(booking.status)) {
      return {
        result: { kind: "BOOKING_NOT_FOUND", message: "Booking not found" } as const,
        newlyCancelled: false,
      }
    }

    const clientRefundClaim = booking.refunds[0]
    if (clientRefundClaim?.status === "SUCCEEDED") {
      return {
        result: {
          kind: "CANCELLED",
          restoredCredit: false,
          bookingId: booking.id,
          clientId: booking.clientId,
        } as const,
        newlyCancelled: false,
        finalizeRefundId: clientRefundClaim.id,
      }
    }
    if (clientRefundClaim) {
      return {
        result: {
          kind: "REFUND_IN_PROGRESS",
          message:
            "The client's refund is still being processed. Retry after Stripe confirms it.",
        } as const,
        newlyCancelled: false,
      }
    }

    if (booking.classSession.startTime < new Date()) {
      return {
        result: {
          kind: "PAST_CLASS",
          message: "Cannot cancel a booking for a class that has already started",
        } as const,
        newlyCancelled: false,
      }
    }

    const funding = classifyBookingFunding({
      paymentId: booking.paymentId,
      hasPaymentRecord: Boolean(booking.payment),
      paidAmount: booking.paidAmount,
      creditLedger: booking.creditLedger,
    })
    const shouldRestoreCredit =
      !funding.isUnsettledFutureCreditReservation &&
      funding.hasSpentCreditLedger
    const cancelledAt = new Date()
    let restoredCredit = false
    let expiredCreditReplaced = false
    let creditNotRestoredReason: CreditNotRestoredReason | null = null

    if (funding.hasSpentCreditLedger && shouldRestoreCredit) {
      const reversal = await reverseClientCreditDebitForBooking(tx, {
        studio,
        studioId: input.studioId,
        clientId: booking.clientId,
        bookingId: booking.id,
        source: input.source,
        metadata: {
          actorUserId: input.actorUserId,
          cancellation: "staff_booking_cancellation",
        },
      })
      if (reversal.kind === "NO_DEBIT") {
        throw new Error("Unable to restore the credit used for this booking")
      }
      restoredCredit =
        reversal.kind === "REVERSED" || reversal.kind === "ALREADY_REVERSED"
      if (reversal.kind === "NOT_RESTORED" && reversal.reason === "GRANT_EXPIRED") {
        // Staff removals always give the credit back. If the pack or membership period
        // has run out since they booked, that means a time-limited replacement credit.
        await grantExpiredCreditReplacement(tx, {
          studio,
          studioId: input.studioId,
          clientId: booking.clientId,
          locationId: booking.classSession.location.id,
          bookingId: booking.id,
          originalGrantId: reversal.grantId,
          source: input.source,
          now: cancelledAt,
        })
        restoredCredit = true
        expiredCreditReplaced = true
      } else if (reversal.kind === "NOT_RESTORED") {
        creditNotRestoredReason = reversal.reason
      }
    }

    const cancellationReason = [
      "Staff removed client from class",
      `source=${input.source}`,
      `actorUserId=${input.actorUserId}`,
      shouldRestoreCredit ? `creditRestored=${restoredCredit}` : null,
      expiredCreditReplaced ? "expiredCreditReplaced=true" : null,
      creditNotRestoredReason
        ? `creditNotRestoredReason=${creditNotRestoredReason}`
        : null,
      booking.paymentId ? "paymentNotAutomaticallyRefunded=true" : null,
      funding.kind === "LEGACY_IMPORTED_CREDIT" ? "legacyImportedCreditBooking=true" : null,
      funding.isUnsettledFutureCreditReservation ? "membershipFutureReservationReleased=true" : null,
    ]
      .filter(Boolean)
      .join("; ")

    await tx.booking.update({
      where: { id: booking.id },
      data: {
        status: "CANCELLED",
        cancelledAt,
        cancellationReason,
        notes: booking.notes
          ? `${booking.notes}\n[${cancelledAt.toISOString()}] ${cancellationReason}`
          : `[${cancelledAt.toISOString()}] ${cancellationReason}`,
      },
    })
    // Staff removals always give a free-class voucher code back, like they give credits back.
    await releaseFreeClassPromotionForCancelledBooking(tx, {
      studioId: input.studioId,
      bookingId: booking.id,
      kind: "STAFF",
      cancelledInTime: true,
    })

    return {
      result: {
        kind: "CANCELLED",
        restoredCredit,
        bookingId: booking.id,
        clientId: booking.clientId,
      } as const,
      newlyCancelled: true,
    }
  }, { maxWait: 10_000, timeout: 30_000 })

  if ("finalizeRefundId" in transactionResult && transactionResult.finalizeRefundId) {
    try {
      const finalized = await finalizeSucceededBookingCancellationRefund(
        transactionResult.finalizeRefundId
      )
      if (finalized.ignored) {
        return {
          kind: "REFUND_IN_PROGRESS",
          message: finalized.reason,
        }
      }
      return transactionResult.result
    } catch (error) {
      console.error("Failed to finalize the client's succeeded refund cancellation:", error)
      return {
        kind: "REFUND_IN_PROGRESS",
        message:
          "The refund succeeded, but booking cancellation is still being finalized. Retry shortly.",
      }
    }
  }

  if (transactionResult.newlyCancelled && transactionResult.result.kind === "CANCELLED") {
    void scheduleAutomationJobsForBookingCancelled(transactionResult.result.bookingId).catch((automationError) => {
      console.error("Failed to schedule staff cancellation automation jobs:", automationError)
    })
  }

  return transactionResult.result
}

export function staffCancelBookingErrorResponse(result: Exclude<StaffCancelBookingResult, { kind: "CANCELLED" }>) {
  const fallback = result.message || "Failed to cancel booking"
  const statusByKind: Partial<Record<typeof result.kind, number>> = {
    BOOKING_NOT_FOUND: 404,
    PAST_CLASS: 400,
    ALREADY_CANCELLED: 400,
    REFUND_IN_PROGRESS: 409,
  }
  const defaultMessages: Partial<Record<typeof result.kind, string>> = {
    BOOKING_NOT_FOUND: "Booking not found",
    PAST_CLASS: "Cannot cancel a booking for a class that has already started",
    ALREADY_CANCELLED: "Booking is already cancelled",
    REFUND_IN_PROGRESS: "The client's refund is still being finalized",
  }

  return {
    error: defaultMessages[result.kind] || fallback,
    status: statusByKind[result.kind] || 500,
  }
}

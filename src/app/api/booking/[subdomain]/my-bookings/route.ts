import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  getNonRefundableCancellationHours,
  resolveBookingCancellationOutcome,
} from "@/lib/cancellation-policy"
import { formatCurrency } from "@/lib/utils"
import { hasRestorableCreditForUntrackedBooking } from "@/lib/location-scoped-credits"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        nonRefundableCancellationHours: true,
        locationScopedCreditsEnabled: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const bookings = await db.booking.findMany({
      where: {
        clientId: decoded.clientId,
        studioId: studio.id
      },
      include: {
        payment: {
          select: {
            currency: true,
          },
        },
        creditLedger: {
          where: {
            OR: [
              { delta: { lt: 0 }, reason: { in: ["booking", "mobile_booking", "membership_future_booking_settled"] } },
              { reason: "membership_future_booking" },
            ],
          },
          select: { id: true, delta: true, reason: true },
        },
        classSession: {
          include: {
            classType: true,
            teacher: { include: { user: true } },
            location: true
          }
        }
      },
      orderBy: [
        { classSession: { startTime: "asc" } },
        { createdAt: "desc" },
      ]
    })

    // Add cancellation policy info to each booking
    const bookingsWithPolicy = await Promise.all(bookings.map(async (booking) => {
      const { payment, creditLedger, ...bookingResponse } = booking
      const classStartTime = new Date(booking.classSession.startTime)
      const now = new Date()
      const hoursUntilClass = (classStartTime.getTime() - now.getTime()) / (1000 * 60 * 60)
      const hasFutureReservation = creditLedger.some((entry) => entry.reason === "membership_future_booking")
      const hasSettledFutureReservation = creditLedger.some((entry) => entry.reason === "membership_future_booking_settled")
      const isUnsettledFutureReservation = hasFutureReservation && !hasSettledFutureReservation
      
      let canCancel = false
      let cancellationInfo = ""
      let cancellationPolicy: {
        type: "FREE" | "LATE" | "NO_REFUND"
        lateFeePercent: number
        refundAmount: number
        refundStatus: string
        creditRestored: boolean
      } | null = null
      
      if (booking.status === "CANCELLED") {
        cancellationInfo = "Already cancelled"
      } else if (classStartTime < now) {
        cancellationInfo = "Class has passed"
      } else {
        const nonRefundableCancellationHours = getNonRefundableCancellationHours(studio.nonRefundableCancellationHours)
        const hasSpentCreditLedger = creditLedger.some((entry) => entry.delta < 0)
        const hasRestorableUntrackedCreditBooking =
          !booking.paymentId &&
          !payment &&
          !hasSpentCreditLedger &&
          !isUnsettledFutureReservation &&
          (booking.paidAmount || 0) <= 0
            ? await hasRestorableCreditForUntrackedBooking(db, {
                studio,
                studioId: studio.id,
                clientId: decoded.clientId,
                locationId: booking.classSession.location.id,
                classStartTime: booking.classSession.startTime,
                bookingCreatedAt: booking.createdAt,
              })
            : false
        const isCreditBooking =
          !booking.paymentId &&
          !payment &&
          ((booking.paidAmount || 0) > 0 || hasSpentCreditLedger || isUnsettledFutureReservation || hasRestorableUntrackedCreditBooking)
        const isSpentCreditBooking = isCreditBooking && !isUnsettledFutureReservation
        const previewRefundAmount = (booking.paidAmount || 0) * 0.5
        const outcome = resolveBookingCancellationOutcome({
          hoursUntilClass,
          nonRefundableCancellationHours,
          paidAmount: booking.paidAmount,
          isCreditBooking: isSpentCreditBooking,
          formattedRefundAmount: formatCurrency(previewRefundAmount, payment?.currency || "usd"),
        })

        canCancel = true
        cancellationInfo = isUnsettledFutureReservation
          ? "You can cancel this reserved next-period membership booking. No credit has been used yet."
          : outcome.message
        cancellationPolicy = {
          type: outcome.cancellationType,
          lateFeePercent: outcome.lateFeePercent,
          refundAmount: outcome.refundAmount,
          refundStatus: outcome.refundStatus,
          creditRestored: isUnsettledFutureReservation ? false : outcome.shouldRestoreCredit,
        }
      }

      return {
        ...bookingResponse,
        membershipCreditStatus: isUnsettledFutureReservation ? "RESERVED_NEXT_INTERVAL" : bookingResponse.membershipCreditStatus,
        canCancel,
        cancellationInfo,
        cancellationPolicy,
        hoursUntilClass: Math.round(hoursUntilClass * 10) / 10
      }
    }))

    return NextResponse.json(bookingsWithPolicy)
  } catch {
    return NextResponse.json({ error: "Failed to fetch bookings" }, { status: 500 })
  }
}

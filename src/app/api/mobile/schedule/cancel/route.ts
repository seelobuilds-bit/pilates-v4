import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
import { sendBookingCancellationEmail, sendWaitlistNotificationEmail } from "@/lib/email"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  normalizeStripeProcessor,
} from "@/lib/stripe-payment-processor"
import {
  type CancellationRefundStatus,
  getNonRefundableCancellationHours,
  resolveBookingCancellationOutcome,
} from "@/lib/cancellation-policy"
import { toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { formatCurrency } from "@/lib/utils"
import { processWaitlistQueue } from "@/lib/waitlist"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import { grantClientCredits, hasRestorableCreditForUntrackedBooking } from "@/lib/location-scoped-credits"

function formatStartTime(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(value)
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded

    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Only clients can cancel bookings" }, { status: 403 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: {
        id: true,
        name: true,
        subdomain: true,
        ownerId: true,
        stripeAccountId: true,
        nonRefundableCancellationHours: true,
        locationScopedCreditsEnabled: true,
      },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const bookingId = String(body?.bookingId || "").trim()

    if (!bookingId) {
      return NextResponse.json({ error: "bookingId is required" }, { status: 400 })
    }

    const clientId = decoded.clientId || decoded.sub

    const booking = await db.booking.findFirst({
      where: {
        id: bookingId,
        studioId: studio.id,
        clientId,
      },
      select: {
        id: true,
        status: true,
        notes: true,
        paidAmount: true,
        paymentId: true,
        createdAt: true,
        payment: true,
        creditLedger: {
          where: {
            OR: [
              { delta: { lt: 0 }, reason: { in: ["booking", "mobile_booking", "membership_future_booking_settled"] } },
              { reason: "membership_future_booking" },
            ],
          },
          select: { id: true, delta: true, reason: true },
        },
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        classSession: {
          select: {
            id: true,
            startTime: true,
            endTime: true,
            timezone: true,
            classType: {
              select: {
                name: true,
              },
            },
            teacher: {
              select: {
                userId: true,
                user: {
                  select: {
                    firstName: true,
                    lastName: true,
                  },
                },
              },
            },
                location: {
                  select: {
                    id: true,
                    name: true,
                    timezone: true,
                  },
            },
          },
        },
      },
    })

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }

    if (booking.status === "CANCELLED") {
      return NextResponse.json({ success: true, bookingId: booking.id, status: booking.status })
    }

    if (booking.classSession.startTime < new Date()) {
      return NextResponse.json({ error: "Cannot cancel a past class booking" }, { status: 400 })
    }

    const now = new Date()
    const hoursUntilClass = (booking.classSession.startTime.getTime() - now.getTime()) / (1000 * 60 * 60)
    const nonRefundableCancellationHours = getNonRefundableCancellationHours(
      studio.nonRefundableCancellationHours
    )
    const hasFutureReservation = booking.creditLedger.some((entry) => entry.reason === "membership_future_booking")
    const hasSettledFutureReservation = booking.creditLedger.some((entry) => entry.reason === "membership_future_booking_settled")
    const isUnsettledFutureReservation = hasFutureReservation && !hasSettledFutureReservation
    const hasSpentCreditLedger = booking.creditLedger.some((entry) => entry.delta < 0)
    const hasRestorableUntrackedCreditBooking =
      !booking.paymentId &&
      !booking.payment &&
      !hasSpentCreditLedger &&
      !isUnsettledFutureReservation &&
      (booking.paidAmount || 0) <= 0
        ? await hasRestorableCreditForUntrackedBooking(db, {
            studio,
            studioId: studio.id,
            clientId,
            locationId: booking.classSession.location.id,
            classStartTime: booking.classSession.startTime,
            bookingCreatedAt: booking.createdAt,
          })
        : false
    const isCreditBooking =
      !booking.paymentId &&
      !booking.payment &&
      ((booking.paidAmount || 0) > 0 || hasSpentCreditLedger || isUnsettledFutureReservation || hasRestorableUntrackedCreditBooking)
    const isSpentCreditBooking = isCreditBooking && !isUnsettledFutureReservation
    const outcome = resolveBookingCancellationOutcome({
      hoursUntilClass,
      nonRefundableCancellationHours,
      paidAmount: booking.paidAmount,
      isCreditBooking: isSpentCreditBooking,
    })

    const cancellationType = outcome.cancellationType
    let refundAmount = outcome.refundAmount
    const lateFeePercent = outcome.lateFeePercent
    const shouldRestoreCredit = isUnsettledFutureReservation ? false : outcome.shouldRestoreCredit
    let refundStatus: CancellationRefundStatus = outcome.refundStatus
    let message = outcome.message
    let refundReference: string | null = null

    if (isUnsettledFutureReservation) {
      message = "Booking cancelled successfully. Your next membership credit was not used."
    }

    if (!isCreditBooking && cancellationType === "LATE") {
      message = `Late cancellation. A 50% cancellation fee applies. You will be refunded ${formatCurrency(
        refundAmount,
        booking.payment?.currency || "usd"
      )}.`
    }

    if (refundAmount > 0) {
      if (!booking.payment || !booking.paymentId) {
        return NextResponse.json(
          { error: "Unable to process refund automatically for this booking (missing payment record)." },
          { status: 400 }
        )
      }

      if (booking.payment.status === "REFUNDED") {
        refundStatus = "ALREADY_REFUNDED"
        refundAmount = booking.payment.refundedAmount ?? refundAmount
      } else {
        const accountScopeId = booking.payment.stripeConnectedAccountId || studio.stripeAccountId
        if (!accountScopeId || !booking.payment.stripePaymentIntentId) {
          return NextResponse.json(
            { error: "Unable to process refund automatically for this booking." },
            { status: 400 }
          )
        }

        try {
          const stripeProcessor = normalizeStripeProcessor(booking.payment.stripeProcessor)
          const runtime = getStripeRuntime(stripeProcessor, accountScopeId)
          const paymentAmount = toMajorCurrencyAmount(booking.payment.amount || 0, booking.payment.currency)
          const alreadyRefundedAmount = Math.max(0, booking.payment.refundedAmount || 0)
          const remainingRefundableAmount = Math.max(0, paymentAmount - alreadyRefundedAmount)
          const nextRefundAmount = Math.min(refundAmount, remainingRefundableAmount)

          if (nextRefundAmount <= 0) {
            refundStatus = "ALREADY_REFUNDED"
            refundAmount = alreadyRefundedAmount
            refundReference = booking.payment.stripeRefundId
          } else {
            const refundAmountMinor = toMinorCurrencyAmount(nextRefundAmount, booking.payment.currency)
            const refund = await runtime.stripe.refunds.create(
              {
                payment_intent: booking.payment.stripePaymentIntentId,
                amount: refundAmountMinor,
              },
              getStripeRequestOptions(runtime, {
                idempotencyKey: `mobile-booking-cancel-refund:${booking.id}:${refundAmountMinor}`,
              })
            )

            const refundedAmount = toMajorCurrencyAmount(refund.amount || refundAmountMinor, booking.payment.currency)
            const cumulativeRefundedAmount = alreadyRefundedAmount + refundedAmount
            const isFullRefund = cumulativeRefundedAmount >= paymentAmount

            await db.payment.update({
              where: { id: booking.payment.id },
              data: {
                status: isFullRefund ? "REFUNDED" : "PARTIALLY_REFUNDED",
                stripeRefundId: refund.id,
                stripeConnectedAccountId: accountScopeId,
                stripeProcessor,
                refundedAmount: cumulativeRefundedAmount,
                refundedAt: new Date(),
                failureMessage: null,
              },
            })

            refundReference = refund.id
            refundStatus = "PROCESSED"
            refundAmount = refundedAmount
          }
        } catch (refundError) {
          const details = refundError instanceof Error ? refundError.message : "Unknown refund error"
          await db.payment.update({
            where: { id: booking.payment.id },
            data: {
              failureMessage: `Refund failed during mobile cancellation: ${details}`,
            },
          })
          return NextResponse.json(
            { error: "Failed to process refund. Cancellation was not completed." },
            { status: 500 }
          )
        }
      }
    }

    if (refundStatus === "ALREADY_REFUNDED") {
      message = "Booking cancelled successfully. Your refund was already processed."
    }

    const cancellationAudit = [
      `Client cancelled via mobile (${cancellationType})`,
      `hoursUntilClass=${Math.round(hoursUntilClass * 10) / 10}`,
      `nonRefundableWindowHours=${nonRefundableCancellationHours}`,
      `refundStatus=${refundStatus}`,
      `refundAmount=${refundAmount.toFixed(2)}`,
      isCreditBooking ? "creditBooking=true" : null,
      hasRestorableUntrackedCreditBooking ? "untrackedImportedCreditBooking=true" : null,
      isUnsettledFutureReservation ? "membershipFutureReservation=true" : null,
      refundReference ? `stripeRefundId=${refundReference}` : null,
    ]
      .filter(Boolean)
      .join("; ")

    const cancelled = await db.$transaction(async (tx) => {
      const updatedBooking = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: cancellationAudit,
          notes: booking.notes
            ? `${booking.notes}\n[${new Date().toISOString()}] ${cancellationAudit}`
            : `[${new Date().toISOString()}] ${cancellationAudit}`,
        },
        select: {
          id: true,
          status: true,
        },
      })

      if (shouldRestoreCredit) {
        await grantClientCredits(tx, {
          studio,
          studioId: studio.id,
          clientId,
          locationId: booking.classSession.location.id,
          amount: 1,
          ledger: {
            reason: "booking_cancellation_restore",
            source: "mobile_client_cancellation",
            bookingId: booking.id,
          },
          grant: {
            kind: ClientCreditGrantKind.REFUND,
            title: "Cancelled booking credit",
            startsAt: new Date(),
            expiresAt: null,
            metadata: {
              originalBookingId: booking.id,
              cancellationType,
            },
          },
        })
      }

      return updatedBooking
    })

    sendBookingCancellationEmail({
      studioId: studio.id,
      studioName: studio.name,
      clientEmail: booking.client.email,
      clientName: booking.client.firstName,
      booking: {
        bookingId: booking.id,
        className: booking.classSession.classType.name,
        teacherName: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
        locationName: booking.classSession.location.name,
        startTime: booking.classSession.startTime,
        endTime: booking.classSession.endTime,
        timeZone: booking.classSession.timezone || booking.classSession.location.timezone || undefined,
        status: cancelled.status,
      },
      refundAmount,
      refundCurrency: booking.payment?.currency || "usd",
      cancellationType,
    }).catch((emailError) => {
      console.error("Failed to send mobile cancellation email:", emailError)
    })

    const { notified } = await processWaitlistQueue(db, {
      classSessionId: booking.classSession.id,
      studioId: studio.id,
    })

    if (notified.length > 0) {
      void Promise.all(
        notified.map((entry) =>
          sendWaitlistNotificationEmail({
        studioId: studio.id,
        studioName: studio.name,
        clientId: entry.client.id,
        clientEmail: entry.client.email,
        clientPhone: entry.client.phone,
        clientName: entry.client.firstName,
        className: entry.classSession.classType.name,
        teacherName: `${entry.classSession.teacher.user.firstName} ${entry.classSession.teacher.user.lastName}`,
        locationName: entry.classSession.location.name,
        startTime: entry.classSession.startTime,
        timeZone: entry.classSession.timezone || entry.classSession.location.timezone || undefined,
        position: entry.position,
        claimUrl: buildWaitlistClaimUrl({
          subdomain: studio.subdomain,
          waitlistId: entry.id,
          requestOrigin: request.nextUrl.origin,
        }),
        expiresAt: entry.expiresAt,
          })
        )
      ).catch((emailError) => {
        console.error("Failed to send waitlist notification after mobile cancellation:", emailError)
      })
    }

    try {
      const targetUserIds = Array.from(new Set([studio.ownerId, booking.classSession.teacher.userId]))
      await sendMobilePushNotification({
        studioId: studio.id,
        userIds: targetUserIds,
        category: "BOOKINGS",
        title: "Booking cancelled",
        body: `${booking.client.firstName} ${booking.client.lastName} cancelled ${booking.classSession.classType.name} (${formatStartTime(booking.classSession.startTime)})`,
        data: {
          type: "mobile_booking_cancelled",
          bookingId: cancelled.id,
          classSessionId: booking.classSession.id,
          clientId: booking.client.id,
        },
      })
    } catch (pushError) {
      console.error("Mobile booking cancellation push failed:", pushError)
    }

    void scheduleAutomationJobsForBookingCancelled(cancelled.id).catch((automationError) => {
      console.error("Failed to schedule mobile cancellation automation jobs:", automationError)
    })

    return NextResponse.json({
      success: true,
      bookingId: cancelled.id,
      status: cancelled.status,
      creditRestored: shouldRestoreCredit,
      cancellationType,
      hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
      refundAmount,
      refundStatus,
      refundReference,
      lateFeePercent,
      message,
      waitlistNotified: notified.length > 0,
      waitlistNotifiedCount: notified.length,
    })
  } catch (error) {
    console.error("Mobile schedule cancel error:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}

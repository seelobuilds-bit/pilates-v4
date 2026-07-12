import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { sendBookingCancellationEmail, sendWaitlistNotificationEmail } from "@/lib/email"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"
import {
  type CancellationRefundStatus,
  getNonRefundableCancellationHours,
  resolveBookingCancellationOutcome,
} from "@/lib/cancellation-policy"
import { formatCurrency } from "@/lib/utils"
import { toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { processWaitlistQueue } from "@/lib/waitlist"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import { scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"
import { grantClientCredits, hasRestorableCreditForUntrackedBooking } from "@/lib/location-scoped-credits"

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string; bookingId: string }> }
) {
  try {
    const { subdomain, bookingId } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        stripeAccountId: true,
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

    const booking = await db.booking.findFirst({
      where: {
        id: bookingId,
        clientId: decoded.clientId,
        studioId: studio.id
      },
      include: {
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
        classSession: {
          include: {
            classType: true,
            location: true,
          }
        }
      }
    })

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }

    // Check if already cancelled
    if (booking.status === "CANCELLED") {
      return NextResponse.json({ error: "Booking is already cancelled" }, { status: 400 })
    }

    // Check if class has already happened
    const classStartTime = new Date(booking.classSession.startTime)
    const now = new Date()
    
    if (classStartTime < now) {
      return NextResponse.json({ 
        error: "Cannot cancel a class that has already started",
        classStartTime: classStartTime.toISOString()
      }, { status: 400 })
    }

    // Calculate hours until class
    const hoursUntilClass = (classStartTime.getTime() - now.getTime()) / (1000 * 60 * 60)
    
    const nonRefundableCancellationHours = getNonRefundableCancellationHours(
      studio.nonRefundableCancellationHours
    )

    let refundReference: string | null = null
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
            clientId: booking.clientId,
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
          const runtime = getStripeRuntime(booking.payment.stripeProcessor, accountScopeId)
          const stripe = runtime.stripe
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
            const refund = await stripe.refunds.create(
              {
                payment_intent: booking.payment.stripePaymentIntentId,
                amount: refundAmountMinor,
              },
              getStripeRequestOptions(runtime, {
                idempotencyKey: `booking-cancel-refund:${booking.id}:${refundAmountMinor}`,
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
                stripeConnectedAccountId: runtime.accountScopeId,
                stripeProcessor: runtime.processor,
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
          if (booking.payment?.id) {
            await db.payment.update({
              where: { id: booking.payment.id },
              data: {
                failureMessage: `Refund failed during client cancellation: ${details}`,
              },
            })
          }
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
      `Client cancelled (${cancellationType})`,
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

    const updatedBooking = await db.$transaction(async (tx) => {
      const nextBooking = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: cancellationAudit,
          notes: booking.notes
            ? `${booking.notes}\n[${new Date().toISOString()}] ${cancellationAudit}`
            : `[${new Date().toISOString()}] ${cancellationAudit}`,
        },
        include: {
          client: true,
          classSession: {
            include: {
              classType: true,
              teacher: { include: { user: true } },
              location: true
            }
          }
        }
      })

      if (shouldRestoreCredit) {
        await grantClientCredits(tx, {
          studio,
          studioId: studio.id,
          clientId: booking.clientId,
          locationId: nextBooking.classSession.location.id,
          amount: 1,
          ledger: {
            reason: "booking_cancellation_restore",
            source: "client_cancellation",
            bookingId: nextBooking.id,
          },
          grant: {
            kind: ClientCreditGrantKind.REFUND,
            title: "Cancelled booking credit",
            startsAt: new Date(),
            expiresAt: null,
            metadata: {
              originalBookingId: nextBooking.id,
              cancellationType,
            },
          },
        })
      }

      return nextBooking
    })

    // Send cancellation confirmation email (don't await)
    sendBookingCancellationEmail({
      studioId: studio.id,
      studioName: studio.name,
      clientEmail: updatedBooking.client.email,
      clientName: updatedBooking.client.firstName,
      booking: {
        bookingId: updatedBooking.id,
        className: updatedBooking.classSession.classType.name,
        teacherName: `${updatedBooking.classSession.teacher.user.firstName} ${updatedBooking.classSession.teacher.user.lastName}`,
        locationName: updatedBooking.classSession.location.name,
        startTime: updatedBooking.classSession.startTime,
        endTime: updatedBooking.classSession.endTime,
        timeZone: updatedBooking.classSession.timezone || updatedBooking.classSession.location.timezone || undefined,
        status: updatedBooking.status
      },
      refundAmount,
      refundCurrency: booking.payment?.currency || "usd",
      cancellationType
    }).catch(err => console.error('Failed to send cancellation email:', err))

    const { notified } = await processWaitlistQueue(db, {
      classSessionId: booking.classSessionId,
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
          subdomain,
          waitlistId: entry.id,
          requestOrigin: request.nextUrl.origin,
        }),
        expiresAt: entry.expiresAt,
          })
        )
      ).catch(err => console.error('Failed to send waitlist notification:', err))
    }

    void scheduleAutomationJobsForBookingCancelled(updatedBooking.id).catch((automationError) => {
      console.error("Failed to schedule cancellation automation jobs:", automationError)
    })

    return NextResponse.json({ 
      success: true,
      cancellationType,
      hoursUntilClass: Math.round(hoursUntilClass * 10) / 10,
      originalAmount: booking.paidAmount || 0,
      refundAmount,
      refundStatus,
      refundReference,
      lateFeePercent,
      message,
      waitlistNotified: notified.length > 0,
      waitlistNotifiedCount: notified.length,
    })
  } catch (error) {
    console.error("Cancellation error:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}

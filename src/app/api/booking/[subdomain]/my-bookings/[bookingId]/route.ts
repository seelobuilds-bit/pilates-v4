import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { sendBookingCancellationEmail, sendWaitlistNotificationEmail } from "@/lib/email"
import { getStripe } from "@/lib/stripe"
import {
  getNonRefundableCancellationHours,
  resolveCancellationPolicy,
} from "@/lib/cancellation-policy"
import { formatCurrency } from "@/lib/utils"
import { processWaitlistQueue } from "@/lib/waitlist"
import { buildWaitlistClaimUrl } from "@/lib/studio-links"
import { scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"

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
        stripeAccountId: true,
        nonRefundableCancellationHours: true,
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
        classSession: {
          include: {
            classType: true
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
    const policy = resolveCancellationPolicy(hoursUntilClass, nonRefundableCancellationHours)

    let cancellationType: "FREE" | "LATE" | "NO_REFUND"
    let refundAmount = booking.paidAmount || 0
    let lateFeePercent = 0
    let message = ""
    let refundReference: string | null = null
    let refundStatus: "NONE" | "PROCESSED" | "ALREADY_REFUNDED" | "CREDIT_RESTORED" | "CREDIT_FORFEITED" = "NONE"
    const isCreditBooking = !booking.paymentId && !booking.payment && (booking.paidAmount || 0) > 0
    let shouldRestoreCredit = false

    if (policy.type === "FREE") {
      cancellationType = "FREE"
      message = "Booking cancelled successfully. Full refund will be processed."
    } else if (policy.type === "LATE") {
      cancellationType = "LATE"
      lateFeePercent = policy.lateFeePercent
      refundAmount = (booking.paidAmount || 0) * policy.refundMultiplier
      message = `Late cancellation. A 50% cancellation fee applies. You will be refunded ${formatCurrency(
        refundAmount,
        booking.payment?.currency || "usd"
      )}.`
    } else {
      cancellationType = "NO_REFUND"
      refundAmount = 0
      lateFeePercent = policy.lateFeePercent
      message = `Cancellation within ${nonRefundableCancellationHours} hours of class. No refund available.`
    }

    if (isCreditBooking) {
      if (policy.type === "FREE") {
        shouldRestoreCredit = true
        refundAmount = 0
        refundStatus = "CREDIT_RESTORED"
        message = "Booking cancelled successfully. Your class credit has been restored."
      } else {
        refundAmount = 0
        refundStatus = "CREDIT_FORFEITED"
        message =
          policy.type === "LATE"
            ? "Late cancellation. The class credit used for this booking will not be restored."
            : `Cancellation within ${nonRefundableCancellationHours} hours of class. The class credit used for this booking will not be restored.`
      }
    } else if (refundAmount > 0) {
      if (!booking.payment || !booking.paymentId) {
        return NextResponse.json(
          { error: "Unable to process refund automatically for this booking (missing payment record)." },
          { status: 400 }
        )
      }

      if (booking.payment.status === "REFUNDED" || booking.payment.status === "PARTIALLY_REFUNDED") {
        refundStatus = "ALREADY_REFUNDED"
        refundAmount = booking.payment.refundedAmount ?? refundAmount
      } else {
        const connectedAccountId = booking.payment.stripeConnectedAccountId || studio.stripeAccountId
        if (!connectedAccountId || !booking.payment.stripePaymentIntentId) {
          return NextResponse.json(
            { error: "Unable to process refund automatically for this booking." },
            { status: 400 }
          )
        }

        try {
          const stripe = getStripe()
          const refundAmountCents = Math.round(refundAmount * 100)
          const refund = await stripe.refunds.create(
            {
              payment_intent: booking.payment.stripePaymentIntentId,
              amount: refundAmountCents,
            },
            { stripeAccount: connectedAccountId }
          )

          const refundedAmountDollars = (refund.amount || refundAmountCents) / 100
          const paymentAmountCents = Math.round(booking.payment.amount || 0)
          const isFullRefund = (refund.amount || refundAmountCents) >= paymentAmountCents

          await db.payment.update({
            where: { id: booking.payment.id },
            data: {
              status: isFullRefund ? "REFUNDED" : "PARTIALLY_REFUNDED",
              stripeRefundId: refund.id,
              stripeConnectedAccountId: connectedAccountId,
              refundedAmount: refundedAmountDollars,
              refundedAt: new Date(),
              failureMessage: null,
            },
          })

          refundReference = refund.id
          refundStatus = "PROCESSED"
          refundAmount = refundedAmountDollars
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
        await tx.client.update({
          where: { id: booking.clientId },
          data: {
            credits: {
              increment: 1,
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
      cancellationType
    }).catch(err => console.error('Failed to send cancellation email:', err))

    const { promoted } = await processWaitlistQueue(db, {
      classSessionId: booking.classSessionId,
      studioId: studio.id,
    })

    if (promoted) {
      sendWaitlistNotificationEmail({
        studioId: studio.id,
        studioName: studio.name,
        clientId: promoted.client.id,
        clientEmail: promoted.client.email,
        clientPhone: promoted.client.phone,
        clientName: promoted.client.firstName,
        className: promoted.classSession.classType.name,
        teacherName: `${promoted.classSession.teacher.user.firstName} ${promoted.classSession.teacher.user.lastName}`,
        locationName: promoted.classSession.location.name,
        startTime: promoted.classSession.startTime,
        timeZone: promoted.classSession.timezone || promoted.classSession.location.timezone || undefined,
        position: promoted.position,
        claimUrl: buildWaitlistClaimUrl({
          subdomain,
          waitlistId: promoted.id,
          requestOrigin: request.nextUrl.origin,
        }),
        expiresAt: promoted.expiresAt!,
      }).catch(err => console.error('Failed to send waitlist notification:', err))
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
      waitlistNotified: !!promoted
    })
  } catch (error) {
    console.error("Cancellation error:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}

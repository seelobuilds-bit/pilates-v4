import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { sendBookingConfirmationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { buildStudioAccountUrl } from "@/lib/studio-links"
import { normalizeSocialTrackingCode, trackSocialLinkConversion } from "@/lib/social-tracking"
import {
  MEMBERSHIP_ADVANCE_RESERVATION_STATUS,
  resolveMembershipAdvanceReservation,
  triggerClientPackAutoRenew,
} from "@/lib/client-booking-plans"
import {
  expireWaitlistHolds,
  getClassAvailabilityWithWaitlist,
  getValidWaitlistClaim,
} from "@/lib/waitlist"
import {
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { getMaxAdvanceBookingDays, isInstantWithinAdvanceBookingWindow } from "@/lib/booking-window"
import { resolveClassSessionTimeZone } from "@/lib/timezone"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import {
  decrementClientCredit,
  findAutoRenewPackPlanForCreditBalance,
  getClientCreditBalance,
} from "@/lib/location-scoped-credits"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      include: {
        appConfig: {
          select: {
            bookingFlowConfig: true,
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return NextResponse.json({ error: "Please sign in to book" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const body = await request.json()
    const { classSessionId, bookingType, offerId, packSize, trackingCode, useCredit, waitlistClaimId } = body
    const normalizedTrackingCode = normalizeSocialTrackingCode(trackingCode)
    const shouldUseCredit = useCredit === true

    // NOTE: This endpoint is intended for free bookings (no Stripe).
    // Paid bookings must go through the PaymentIntent flow.
    const decision = await db.$transaction(async (tx) => {
      // Lock the class session row to prevent overbooking races
      await lockClassSession(tx, classSessionId)

      const classSession = await tx.classSession.findFirst({
        where: { id: classSessionId, studioId: studio.id },
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      })

      if (!classSession) {
        throw new Error("Class not found")
      }

      const bookingFlow = resolveClassBookingFlowForLocation({
        studioConfig: studio.appConfig?.bookingFlowConfig,
        classOverride: classSession.classType.bookingFlowConfig,
        locationId: classSession.location.id,
        locationName: classSession.location.name,
      })
      const resolvedBookingType =
        bookingType === "single" || bookingType === "recurring" || bookingType === "pack"
          ? bookingType
          : bookingFlow.defaultMode

      if (!isBookingTypeAllowed(bookingFlow, resolvedBookingType)) {
        throw new Error("This class does not allow that booking option")
      }

      const bookingOffer = resolveBookingFlowOffer(
        bookingFlow,
        resolvedBookingType,
        typeof offerId === "string" ? offerId : null
      )
      if (!bookingOffer) {
        throw new Error("This class does not have a matching booking option")
      }

      const resolvedPackSize =
        resolvedBookingType === "pack" && "packSize" in bookingOffer
          ? bookingOffer.packSize
          : bookingFlow.packSizes.includes(Number(packSize))
            ? Number(packSize)
            : bookingFlow.packSizes[0] || 1

      // Check if class has started (can't book past classes)
      if (new Date(classSession.startTime) < new Date()) {
        throw new Error("This class has already started")
      }

      const bookingWindowTimeZone = resolveClassSessionTimeZone({
        classSessionTimeZone: classSession.timezone,
        locationTimeZone: classSession.location.timezone,
        studioTimeZone: studio.timezone,
        country: studio.country,
      })
      if (!isInstantWithinAdvanceBookingWindow({
        instant: classSession.startTime,
        timeZone: bookingWindowTimeZone,
        maxAdvanceBookingDays: getMaxAdvanceBookingDays(studio.appConfig?.bookingFlowConfig),
      })) {
        throw new Error("This class is outside the studio booking window")
      }

      await expireWaitlistHolds(tx, classSessionId)

      // Calculate amount (in dollars)
      let amount = calculateBookingFlowPrice({
        basePrice: classSession.classType.price,
        bookingType: resolvedBookingType,
        flow: bookingFlow,
        packSize: resolvedPackSize,
        offerId: bookingOffer.id,
      })

      if (shouldUseCredit && resolvedBookingType !== "single") {
        throw new Error("Credits can only be used for single class bookings")
      }

      let membershipAdvanceReservation: {
        planId: string
        intervalStart: Date
        intervalEnd: Date
      } | null = null

      if (shouldUseCredit) {
        const creditBalance = await getClientCreditBalance(tx, {
          studio,
          studioId: studio.id,
          clientId: decoded.clientId,
          locationId: classSession.location.id,
        })
        if (creditBalance <= 0) {
          const reservation = await resolveMembershipAdvanceReservation(tx, {
            studioId: studio.id,
            clientId: decoded.clientId,
            locationId: classSession.location.id,
            classStart: classSession.startTime,
          })
          if (!reservation.ok) {
            throw new Error(reservation.message)
          }
          membershipAdvanceReservation = {
            planId: reservation.plan.id,
            intervalStart: reservation.interval.start,
            intervalEnd: reservation.interval.end,
          }
        }
        amount = 0
      }

      if (amount > 0) {
        throw new Error("Payment required")
      }

      // Prevent double booking
      const existingBooking = await tx.booking.findFirst({
        where: {
          clientId: decoded.clientId,
          classSessionId,
          status: { in: ["CONFIRMED", "PENDING"] },
        },
        select: { id: true },
      })

      if (existingBooking) {
        throw new Error("You have already booked this class")
      }

      const validWaitlistClaim = waitlistClaimId
        ? await getValidWaitlistClaim(tx, {
            waitlistId: String(waitlistClaimId),
            clientId: decoded.clientId,
            studioId: studio.id,
            classSessionId,
          })
        : null

      if (waitlistClaimId && !validWaitlistClaim) {
        throw new Error("Waitlist claim is no longer available")
      }

      const availability = await getClassAvailabilityWithWaitlist(tx, classSessionId, {
        ignoreWaitlistId: validWaitlistClaim?.id || null,
      })

      if (!availability || availability.isFull) {
        throw new Error("Class is full")
      }

      let autoRenewPackPlanId: string | null = null
      if (shouldUseCredit) {
        const currentCredits = await getClientCreditBalance(tx, {
          studio,
          studioId: studio.id,
          clientId: decoded.clientId,
          locationId: classSession.location.id,
        })

        if (currentCredits === 1) {
          const autoRenewPack = await findAutoRenewPackPlanForCreditBalance(tx, {
            studio,
            studioId: studio.id,
            clientId: decoded.clientId,
            locationId: classSession.location.id,
          })
          autoRenewPackPlanId = autoRenewPack?.id || null
        }
      }

      const booking = await tx.booking.create({
        data: {
          studioId: studio.id,
          clientId: decoded.clientId,
          classSessionId,
          status: "CONFIRMED",
          paidAmount: shouldUseCredit ? classSession.classType.price : 0,
          membershipCreditPlanId: membershipAdvanceReservation?.planId || null,
          membershipCreditStatus: membershipAdvanceReservation
            ? MEMBERSHIP_ADVANCE_RESERVATION_STATUS.RESERVED
            : null,
          membershipCreditIntervalStart: membershipAdvanceReservation?.intervalStart || null,
          membershipCreditIntervalEnd: membershipAdvanceReservation?.intervalEnd || null,
        },
        include: {
          client: true,
          classSession: {
            include: {
              classType: true,
              teacher: { include: { user: true } },
              location: true,
            },
          },
        },
      })

      if (shouldUseCredit && !membershipAdvanceReservation) {
        const creditDebit = await decrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId: decoded.clientId,
          locationId: classSession.location.id,
          ledger: {
            reason: "booking",
            source: "client_booking",
            bookingId: booking.id,
          },
        })

        if (!creditDebit.ok) {
          throw new Error("No class credits available")
        }
      }

      if (validWaitlistClaim) {
        await tx.waitlist.update({
          where: { id: validWaitlistClaim.id },
          data: {
            status: "CLAIMED",
            expiresAt: null,
          },
        })
      }

      return {
        booking,
        autoRenewPackPlanId,
      }
    })

    const booking = decision.booking

    if (decision.autoRenewPackPlanId) {
      const renewalResult = await triggerClientPackAutoRenew(decision.autoRenewPackPlanId)
      if (!renewalResult.renewed) {
        console.error("[BOOKING] Class pack auto-renew was not completed:", renewalResult)
      }
    }

    if (normalizedTrackingCode) {
      const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || ""
      const userAgent = request.headers.get("user-agent") || ""
      const fingerprint = `${forwardedFor}|${userAgent}|${decoded.clientId}`
      void trackSocialLinkConversion({
        studioId: studio.id,
        trackingCode: normalizedTrackingCode,
        bookingId: booking.id,
        revenue: booking.paidAmount || 0,
        fingerprint
      }).catch((trackingError) => {
        console.error("[BOOKING] Failed to track social conversion:", trackingError)
      })
    }

    // Send booking confirmation email
    console.log(`[BOOKING] Sending confirmation email to ${booking.client.email}`)
    sendBookingConfirmationEmail({
      studioId: studio.id,
      studioName: studio.name,
      clientEmail: booking.client.email,
      clientName: booking.client.firstName,
      booking: {
        bookingId: booking.id,
        className: booking.classSession.classType.name,
        teacherName: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
        locationName: booking.classSession.location.name,
        locationAddress: booking.classSession.location.address || undefined,
        startTime: booking.classSession.startTime,
        endTime: booking.classSession.endTime,
        timeZone: booking.classSession.timezone || booking.classSession.location.timezone || undefined,
        amount: undefined,
        status: booking.status
      },
      manageBookingUrl: buildStudioAccountUrl({ subdomain, requestOrigin: request.nextUrl.origin })
    }).then(result => {
      console.log(`[BOOKING] Email result:`, result)
    }).catch(err => {
      console.error('[BOOKING] Failed to send booking confirmation:', err)
    })

    void scheduleAutomationJobsForBookingCreated(booking.id).catch((automationError) => {
      console.error("[BOOKING] Failed to schedule automation jobs:", automationError)
    })

    return NextResponse.json({ 
      success: true, 
      bookingId: booking.id,
      status: booking.status,
      requiresPayment: false,
      amount: 0,
      classDetails: {
        name: booking.classSession.classType.name,
        startTime: booking.classSession.startTime,
        location: booking.classSession.location.name,
        teacher: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`
      }
    })
  } catch (error) {
    console.error("Booking error:", error)

    const message = error instanceof Error ? error.message : "Failed to create booking"
    if (message === "Payment required") {
      return NextResponse.json({ error: "Payment required for this class" }, { status: 400 })
    }
    if (message === "Class not found") {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }
    if (message === "This class has already started") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (message === "Class is full") {
      return NextResponse.json(
        { error: "Class is full", spotsLeft: 0, canJoinWaitlist: true },
        { status: 400 }
      )
    }
    if (message === "Waitlist claim is no longer available") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (message === "You have already booked this class") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (message === "No class credits available" || message === "Credits can only be used for single class bookings") {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (
      message === "You have already reserved all credits for your next membership period." ||
      message === "Your current membership credits are used. You can use next period credits for classes after your next renewal date."
    ) {
      return NextResponse.json({ error: message }, { status: 400 })
    }

    return NextResponse.json({ error: "Failed to create booking" }, { status: 500 })
  }
}

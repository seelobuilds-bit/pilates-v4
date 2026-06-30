import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { sendBookingConfirmationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { buildStudioAccountUrl } from "@/lib/studio-links"
import { normalizeSocialTrackingCode, trackSocialLinkConversion } from "@/lib/social-tracking"
import {
  createFutureMembershipBookingReservation,
  resolveFutureMembershipBookingReservation,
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

function normalizeSeatQuantity(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(10, Math.max(1, Math.trunc(parsed)))
}

const BOOKING_RULE_ERRORS = new Set([
  "This class does not allow that booking option",
  "This class does not have a matching booking option",
  "This class is outside the studio booking window",
  "Waitlist claims can only book one spot",
])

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
    const seatQuantity = normalizeSeatQuantity(body?.quantity)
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
        bookingType === "intro" || bookingType === "single" || bookingType === "recurring" || bookingType === "pack"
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

      if (resolvedBookingType === "intro") {
        throw new Error("Payment required")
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

      let futureMembershipReservation: Awaited<ReturnType<typeof resolveFutureMembershipBookingReservation>> = null
      if (shouldUseCredit) {
        const creditBalance = await getClientCreditBalance(tx, {
          studio,
          studioId: studio.id,
          clientId: decoded.clientId,
          locationId: classSession.location.id,
        })
        if (creditBalance <= 0) {
          futureMembershipReservation = await resolveFutureMembershipBookingReservation(tx, {
            studio,
            studioId: studio.id,
            clientId: decoded.clientId,
            locationId: classSession.location.id,
            classStartTime: classSession.startTime,
          })
          if (!futureMembershipReservation) {
            throw new Error("No class credits available")
          }
          if (futureMembershipReservation.remainingFutureCredits < seatQuantity) {
            throw new Error("No future membership credits available")
          }
        } else if (creditBalance < seatQuantity) {
          throw new Error("No class credits available")
        }
        amount = 0
      }

      if (amount > 0) {
        throw new Error("Payment required")
      }

      const existingBooking = await tx.booking.findFirst({
        where: {
          clientId: decoded.clientId,
          classSessionId,
          status: { in: ["CONFIRMED", "PENDING"] },
        },
        select: { id: true },
      })

      if (existingBooking && seatQuantity === 1) {
        throw new Error("You have already booked this class")
      }

      if (waitlistClaimId && seatQuantity > 1) {
        throw new Error("Waitlist claims can only book one spot")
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

      if (!availability || availability.spotsLeft < seatQuantity) {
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

      const bookingGroupId = seatQuantity > 1 ? `bg_${randomUUID().replace(/-/g, "")}` : null
      const bookings = []
      for (let seatIndex = 0; seatIndex < seatQuantity; seatIndex += 1) {
        const booking = await tx.booking.create({
          data: {
            studioId: studio.id,
            clientId: decoded.clientId,
            classSessionId,
            status: "CONFIRMED",
            paidAmount: shouldUseCredit ? classSession.classType.price : 0,
            bookingGroupId,
            seatNumber: seatIndex + 1,
            attendeeName: seatIndex === 0 ? null : `Guest ${seatIndex + 1}`,
            isPrimarySeat: seatIndex === 0,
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
        bookings.push(booking)
      }

      if (shouldUseCredit) {
        for (const booking of bookings) {
          if (futureMembershipReservation) {
            await createFutureMembershipBookingReservation(tx, {
              studio,
              studioId: studio.id,
              clientId: decoded.clientId,
              locationId: classSession.location.id,
              bookingId: booking.id,
              reservation: futureMembershipReservation,
              source: "client_booking",
            })
          } else {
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
        booking: bookings[0],
        bookingIds: bookings.map((booking) => booking.id),
        autoRenewPackPlanId,
      }
    }, {
      maxWait: 10000,
      timeout: 30000,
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

    // Send booking confirmation email before returning so serverless teardown cannot drop it.
    console.log(`[BOOKING] Sending confirmation email to ${booking.client.email}`)
    try {
      const emailResult = await sendBookingConfirmationEmail({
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
      })
      console.log(`[BOOKING] Email result:`, emailResult)
    } catch (err) {
      console.error('[BOOKING] Failed to send booking confirmation:', err)
    }

    for (const bookingId of decision.bookingIds || [booking.id]) {
      void scheduleAutomationJobsForBookingCreated(bookingId).catch((automationError) => {
        console.error("[BOOKING] Failed to schedule automation jobs:", automationError)
      })
    }

    return NextResponse.json({ 
      success: true, 
      bookingId: booking.id,
      bookingIds: decision.bookingIds || [booking.id],
      quantity: seatQuantity,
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
    if (
      message === "No class credits available" ||
      message === "No future membership credits available" ||
      message === "Credits can only be used for single class bookings"
    ) {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    if (BOOKING_RULE_ERRORS.has(message)) {
      return NextResponse.json({ error: message }, { status: 400 })
    }

    const payload: { error: string; debugError?: string } = { error: "Failed to create booking" }
    if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production") {
      payload.debugError = message
    }

    return NextResponse.json(payload, { status: 500 })
  }
}

import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { sendBookingConfirmationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { trackSocialLinkConversion } from "@/lib/social-tracking"
import { setCustomerDefaultCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"
import { upsertClientPackAutoRenewPlan, upsertClientRecurringBookingPlan } from "@/lib/client-booking-plans"
import { buildStudioAccountUrl } from "@/lib/studio-links"
import {
  expireWaitlistHolds,
  getClassAvailabilityWithWaitlist,
  getValidWaitlistClaim,
} from "@/lib/waitlist"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { decrementClientCredit, grantClientCredits } from "@/lib/location-scoped-credits"

function normalizeSeatQuantity(value: unknown) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(10, Math.max(1, Math.trunc(parsed)))
}

function parseClassSessionIds(metadata: Record<string, string>, fallback: string | undefined) {
  const ids: string[] = []
  if (metadata.classSessionIds) {
    try {
      const parsed = JSON.parse(metadata.classSessionIds)
      if (Array.isArray(parsed)) {
        ids.push(...parsed.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0))
      }
    } catch {
      // Fall back to the primary session metadata below.
    }
  }
  if (fallback) ids.unshift(fallback)
  return Array.from(new Set(ids.map((entry) => entry.trim()))).slice(0, 12)
}

function parseClassSessionQuantities(metadata: Record<string, string>, fallbackIds: string[], fallbackQuantity: number) {
  const parsedQuantities = new Map<string, number>()
  if (metadata.classSessionQuantities) {
    try {
      const parsed = JSON.parse(metadata.classSessionQuantities)
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (!entry || typeof entry !== "object") continue
          const classSessionId = "classSessionId" in entry && typeof entry.classSessionId === "string" ? entry.classSessionId.trim() : ""
          if (!classSessionId) continue
          parsedQuantities.set(classSessionId, normalizeSeatQuantity("quantity" in entry ? entry.quantity : fallbackQuantity))
        }
      }
    } catch {
      // Fall back to classSessionIds + quantity metadata below.
    }
  }

  return fallbackIds.map((classSessionId) => ({
    classSessionId,
    quantity: parsedQuantities.get(classSessionId) || fallbackQuantity,
  }))
}

function parsePositiveMoney(value: unknown, fallback: number) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

// POST - Confirm payment succeeded and create booking
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const { paymentIntentId, paymentId } = body

    if (!paymentIntentId || !paymentId) {
      return NextResponse.json(
        { error: "paymentIntentId and paymentId are required" },
        { status: 400 }
      )
    }

    // Get studio
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        stripeAccountId: true,
        locationScopedCreditsEnabled: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    // Get payment record. If the browser submits a stale paymentId after Stripe succeeds,
    // recover by trusting the succeeded PaymentIntent's own payment record instead.
    let payment = await db.payment.findUnique({
      where: { id: paymentId },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }

    if (payment.studioId !== studio.id) {
      return NextResponse.json({ error: "Payment does not belong to this studio" }, { status: 400 })
    }

    if (payment.stripePaymentIntentId && payment.stripePaymentIntentId !== paymentIntentId) {
      const intentPayment = await db.payment.findUnique({
        where: { stripePaymentIntentId: paymentIntentId },
      })

      if (!intentPayment || intentPayment.studioId !== studio.id) {
        return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
      }

      payment = intentPayment
    }

    const accountScopeId = payment.stripeConnectedAccountId || studio.stripeAccountId
    if (!accountScopeId) {
      return NextResponse.json({ error: "Payment account not found" }, { status: 400 })
    }

    const runtime = getStripeRuntime(payment.stripeProcessor, accountScopeId)
    const stripe = runtime.stripe

    // Verify payment intent status against the connected account used at creation time.
    const paymentIntent = await stripe.paymentIntents.retrieve(
      paymentIntentId,
      getStripeRequestOptions(runtime)
    )

    if (paymentIntent.status !== "succeeded") {
      return NextResponse.json({
        error: "Payment not completed",
        status: paymentIntent.status
      }, { status: 400 })
    }

    // Update payment status
    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "SUCCEEDED",
        stripeChargeId: paymentIntent.latest_charge as string,
        stripePaymentIntentId: paymentIntentId,
        stripeConnectedAccountId: runtime.accountScopeId,
        stripeProcessor: runtime.processor,
      },
    })

    // Get class session ID from metadata
    const classSessionId = paymentIntent.metadata.classSessionId
    const classSessionIds = parseClassSessionIds(paymentIntent.metadata, classSessionId)
    const clientId = paymentIntent.metadata.clientId
    const metadataCreditsPurchased = Number.parseInt(paymentIntent.metadata?.creditsPurchased || "1", 10)
    const creditsPurchased = Number.isFinite(metadataCreditsPurchased) && metadataCreditsPurchased > 0
      ? metadataCreditsPurchased
      : 1
    const bookingType = paymentIntent.metadata?.bookingType || "single"
    const seatQuantity = normalizeSeatQuantity(paymentIntent.metadata?.quantity)
    const classSessionQuantities = parseClassSessionQuantities(paymentIntent.metadata, classSessionIds, seatQuantity)
    const quantityForSession = (sessionId: string) =>
      classSessionQuantities.find((entry) => entry.classSessionId === sessionId)?.quantity || seatQuantity
    const autoRenewRequested = paymentIntent.metadata?.autoRenew === "true"
    const offerLabel =
      paymentIntent.metadata?.offerLabel || (bookingType === "recurring" ? "Membership" : bookingType === "intro" ? "Intro offer" : "Class pack")
    const recurringInterval = paymentIntent.metadata?.recurringInterval || null
    const recurringIntervalCount = Number.parseInt(paymentIntent.metadata?.recurringIntervalCount || "1", 10)
    const packExpiresAfterDays = Number.parseInt(paymentIntent.metadata?.packExpiresAfterDays || "", 10)
    const waitlistClaimId = paymentIntent.metadata?.waitlistClaimId || null
    const nextChargeAtRaw = paymentIntent.metadata?.nextChargeAt || null
    const nextChargeAt =
      nextChargeAtRaw && !Number.isNaN(new Date(nextChargeAtRaw).getTime()) ? new Date(nextChargeAtRaw) : null
    const currentIntervalStartRaw = paymentIntent.metadata?.currentIntervalStart || null
    const currentIntervalEndRaw = paymentIntent.metadata?.currentIntervalEnd || null
    const currentIntervalStart =
      currentIntervalStartRaw && !Number.isNaN(new Date(currentIntervalStartRaw).getTime())
        ? new Date(currentIntervalStartRaw)
        : new Date()
    const currentIntervalEnd =
      currentIntervalEndRaw && !Number.isNaN(new Date(currentIntervalEndRaw).getTime())
        ? new Date(currentIntervalEndRaw)
        : nextChargeAt
    const stripePaymentMethodId =
      typeof paymentIntent.payment_method === "string"
        ? paymentIntent.payment_method
        : paymentIntent.payment_method?.id || null
    const stripeCustomerId =
      typeof paymentIntent.customer === "string"
        ? paymentIntent.customer
        : paymentIntent.customer?.id || null
    const paymentAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
    const metadataBookedSeats = Number.parseInt(paymentIntent.metadata?.totalBookedSeats || "", 10)
    const totalBookedSeats = Math.max(
      1,
      Number.isFinite(metadataBookedSeats) && metadataBookedSeats > 0
        ? metadataBookedSeats
        : classSessionQuantities.reduce((sum, entry) => sum + entry.quantity, 0)
    )
    const existingCreditsApplied = Math.max(0, Number.parseInt(paymentIntent.metadata?.existingCreditsApplied || "0", 10) || 0)
    const offerBaseAmount = parsePositiveMoney(paymentIntent.metadata?.offerBaseAmountMajor, paymentAmount)
    const unitBookingAmount = paymentAmount / totalBookedSeats

    if (!classSessionId || classSessionIds.length === 0 || !clientId) {
      return NextResponse.json({ error: "Missing booking information" }, { status: 400 })
    }

    if (stripePaymentMethodId && stripeCustomerId) {
      try {
        await setCustomerDefaultCardOnFileForRuntime({
          runtime,
          customerId: stripeCustomerId,
          paymentMethodId: stripePaymentMethodId,
        })
      } catch (error) {
        console.error("[BOOKING] Failed to set default card on file:", error)
      }
    }

    let decision
    try {
      decision = await db.$transaction(async (tx) => {
      for (const id of classSessionIds) {
        await lockClassSession(tx, id)
      }

      const classSessions = await tx.classSession.findMany({
        where: { id: { in: classSessionIds }, studioId: studio.id },
        include: {
          classType: true,
          teacher: { include: { user: true } },
          location: true,
        },
      })
      const orderedClassSessions = classSessionIds.map((id) => classSessions.find((session) => session.id === id)!).filter(Boolean)
      const classSession = orderedClassSessions[0]

      if (!classSession || orderedClassSessions.length !== classSessionIds.length) {
        return { kind: "NOT_FOUND" as const }
      }

      if (orderedClassSessions.some((session) => new Date(session.startTime) < new Date())) {
        return { kind: "STARTED" as const }
      }

      for (const session of orderedClassSessions) {
        await expireWaitlistHolds(tx, session.id)
      }

      const validWaitlistClaim = waitlistClaimId
        ? await getValidWaitlistClaim(tx, {
            waitlistId: waitlistClaimId,
            clientId,
            studioId: studio.id,
            classSessionId: classSession.id,
          })
        : null

      if (waitlistClaimId && !validWaitlistClaim) {
        return { kind: "CLAIM_INVALID" as const }
      }

      // Duplicate booking check (any payment)
      const existingActiveBooking = await tx.booking.findFirst({
        where: {
          clientId,
          classSessionId: { in: classSessionIds },
          status: { in: ["CONFIRMED", "PENDING"] },
        },
        include: {
          classSession: {
            include: {
              classType: true,
              teacher: { include: { user: true } },
              location: true,
            },
          },
          client: true,
        },
      })

      if (existingActiveBooking) {
        if (existingActiveBooking.paymentId === payment.id) {
          return { kind: "ALREADY_BOOKED" as const, booking: existingActiveBooking }
        }
        if (classSessionIds.length > 1 || totalBookedSeats === 1) {
          return { kind: "DUPLICATE" as const, existingBookingId: existingActiveBooking.id }
        }
      }

      if (bookingType === "intro") {
        const previousBooking = await tx.booking.findFirst({
          where: {
            clientId,
            studioId: studio.id,
            status: { not: "CANCELLED" },
          },
          select: { id: true },
        })

        if (previousBooking) {
          return { kind: "INTRO_INELIGIBLE" as const }
        }
      }

      for (const session of orderedClassSessions) {
        const availability = await getClassAvailabilityWithWaitlist(tx, session.id, {
          ignoreWaitlistId: validWaitlistClaim?.id || null,
        })
        if (!availability || availability.spotsLeft < quantityForSession(session.id)) {
          return { kind: "FULL" as const }
        }
      }

      const bookingGroupId = totalBookedSeats > 1 ? `bg_${randomUUID().replace(/-/g, "")}` : null
      const bookings = []
      let globalSeatIndex = 0
      for (const session of orderedClassSessions) {
        const sessionQuantity = quantityForSession(session.id)
        for (let seatIndex = 0; seatIndex < sessionQuantity; seatIndex += 1) {
          globalSeatIndex += 1
          const booking = await tx.booking.create({
            data: {
              clientId,
              classSessionId: session.id,
              studioId: studio.id,
              status: "CONFIRMED",
              paymentId: payment.id,
              paidAmount: unitBookingAmount,
              bookingGroupId,
              seatNumber: seatIndex + 1,
              attendeeName: seatIndex === 0 ? null : `Guest ${seatIndex + 1}`,
              isPrimarySeat: globalSeatIndex === 1,
            },
            include: {
              classSession: {
                include: {
                  classType: true,
                  teacher: { include: { user: true } },
                  location: true,
                },
              },
              client: true,
            },
          })
          bookings.push(booking)
        }
      }
      const booking = bookings[0]

      let creditGrantId: string | null = null
      if (bookingType === "pack" || bookingType === "recurring" || bookingType === "intro") {
        const packExpiresAt =
          (bookingType === "pack" || bookingType === "intro") && Number.isFinite(packExpiresAfterDays) && packExpiresAfterDays > 0
            ? new Date(Date.now() + packExpiresAfterDays * 24 * 60 * 60 * 1000)
            : null
        const grantResult = await grantClientCredits(tx, {
          studio,
          studioId: studio.id,
          clientId,
          locationId: classSession.location.id,
          amount: creditsPurchased,
          ledger: {
            reason: bookingType === "recurring" ? "membership_initial_grant" : "pack_purchase",
            source: "stripe",
            bookingId: booking.id,
            paymentId: payment.id,
          },
          grant: {
            kind: bookingType === "recurring" ? ClientCreditGrantKind.MEMBERSHIP : ClientCreditGrantKind.PACK,
            title: offerLabel,
            startsAt: bookingType === "recurring" ? currentIntervalStart : new Date(),
            expiresAt: bookingType === "recurring" ? currentIntervalEnd : packExpiresAt,
            amountPaid: offerBaseAmount,
            currency: payment.currency,
          },
        })
        creditGrantId = grantResult.grantId

        for (const bookedSeat of bookings.slice(0, creditsPurchased)) {
          const creditDebit = await decrementClientCredit(tx, {
            studio,
            studioId: studio.id,
            clientId,
            locationId: classSession.location.id,
            ledger: {
              reason: bookingType === "recurring" ? "membership_booking" : "pack_booking",
              source: "stripe",
              bookingId: bookedSeat.id,
              paymentId: payment.id,
            },
          })
          if (!creditDebit.ok) {
            throw new Error("Unable to apply purchased credit to selected class")
          }
        }

        for (const bookedSeat of bookings.slice(creditsPurchased, creditsPurchased + existingCreditsApplied)) {
          const creditDebit = await decrementClientCredit(tx, {
            studio,
            studioId: studio.id,
            clientId,
            locationId: classSession.location.id,
            ledger: {
              reason: bookingType === "recurring" ? "membership_booking" : "pack_booking",
              source: "existing_credit",
              bookingId: bookedSeat.id,
              paymentId: payment.id,
            },
          })
          if (!creditDebit.ok) {
            throw new Error("Unable to apply existing credit to selected class")
          }
        }
      } else if (bookingType === "single" && existingCreditsApplied > 0) {
        for (const bookedSeat of bookings.slice(0, existingCreditsApplied)) {
          const creditDebit = await decrementClientCredit(tx, {
            studio,
            studioId: studio.id,
            clientId,
            locationId: bookedSeat.classSession.location.id,
            ledger: {
              reason: "booking",
              source: "existing_credit",
              bookingId: bookedSeat.id,
              paymentId: payment.id,
            },
          })
          if (!creditDebit.ok) {
            throw new Error("Unable to apply existing credit to selected class")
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

      return { kind: "BOOKED" as const, booking, bookings, creditGrantId }
      }, {
        maxWait: 10000,
        timeout: 30000,
      })
    } catch (bookingError) {
      console.error("[BOOKING] Payment succeeded but booking creation failed:", bookingError)

      try {
        const refund = await stripe.refunds.create(
          { payment_intent: paymentIntentId },
          getStripeRequestOptions(runtime, {
            idempotencyKey: `booking-confirm-refund:${payment.id}:creation-error`,
          })
        )

        await db.payment.update({
          where: { id: payment.id },
          data: {
            status: "REFUNDED",
            stripeRefundId: refund.id,
            refundedAmount: toMajorCurrencyAmount(refund.amount || paymentIntent.amount_received || 0, payment.currency),
            refundedAt: new Date(),
            failureMessage: "Payment was automatically refunded because booking creation failed after Stripe confirmed payment.",
          },
        })
      } catch (refundErr) {
        console.error("[BOOKING] Refund failed after booking creation error:", refundErr)
        await db.payment.update({
          where: { id: payment.id },
          data: {
            failureMessage: "Stripe payment succeeded but booking creation failed and automatic refund failed; manual intervention required.",
          },
        })
      }

      return NextResponse.json(
        {
          error:
            "Payment completed but the booking could not be created. We have started an automatic refund; please try again in a moment.",
        },
        { status: 500 }
      )
    }

    if (decision.kind === "ALREADY_BOOKED") {
      return NextResponse.json({
        success: true,
        booking: {
          id: decision.booking.id,
          className: decision.booking.classSession.classType.name,
          date: decision.booking.classSession.startTime,
          location: decision.booking.classSession.location.name,
          teacher: `${decision.booking.classSession.teacher.user.firstName} ${decision.booking.classSession.teacher.user.lastName}`,
          price: paymentAmount,
        },
      })
    }

    if (decision.kind !== "BOOKED") {
      // Payment succeeded but we couldn't create a booking. Refund immediately.
      try {
        const refund = await stripe.refunds.create(
          { payment_intent: paymentIntentId },
          getStripeRequestOptions(runtime, {
            idempotencyKey: `booking-confirm-refund:${payment.id}:${decision.kind}`,
          })
        )

        await db.payment.update({
          where: { id: payment.id },
          data: {
            status: "REFUNDED",
            stripeRefundId: refund.id,
            refundedAmount: toMajorCurrencyAmount(refund.amount || paymentIntent.amount_received || 0, payment.currency),
            refundedAt: new Date(),
          },
        })
      } catch (refundErr) {
        console.error("[BOOKING] Refund failed:", refundErr)
        // Keep payment as SUCCEEDED if refund fails; manual intervention required.
      }

      if (decision.kind === "DUPLICATE") {
        return NextResponse.json(
          { error: "You have already booked this class" },
          { status: 400 }
        )
      }

      if (decision.kind === "FULL") {
        return NextResponse.json(
          { error: "Class is full" },
          { status: 400 }
        )
      }

      if (decision.kind === "CLAIM_INVALID") {
        return NextResponse.json(
          { error: "Waitlist claim is no longer available" },
          { status: 400 }
        )
      }

      if (decision.kind === "INTRO_INELIGIBLE") {
        return NextResponse.json(
          { error: "Sorry, intro offers are only available for your first booking." },
          { status: 400 }
        )
      }

      if (decision.kind === "STARTED") {
        return NextResponse.json(
          { error: "This class has already started" },
          { status: 400 }
        )
      }

      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    const booking = decision.booking
    const trackingCode = paymentIntent.metadata?.trackingCode || null

    try {
      if (bookingType === "pack" && autoRenewRequested && stripePaymentMethodId) {
        await upsertClientPackAutoRenewPlan({
          studioId: studio.id,
          clientId,
          classTypeName: booking.classSession.classType.name,
          teacherName: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
          locationName: booking.classSession.location.name,
          locationId: booking.classSession.location.id,
          creditsPerRenewal: creditsPurchased,
          pricePerCycle: offerBaseAmount,
          currency: payment.currency,
          stripePaymentMethodId,
          stripeConnectedAccountId: runtime.accountScopeId,
          stripeProcessor: runtime.processor,
          stripeCustomerId,
          expiresAfterDays:
            Number.isFinite(packExpiresAfterDays) && packExpiresAfterDays > 0 ? packExpiresAfterDays : null,
        })
      }

      if (bookingType === "recurring") {
        const creditsPerInterval = Number.isFinite(metadataCreditsPurchased) && metadataCreditsPurchased > 0
          ? metadataCreditsPurchased
          : creditsPurchased
        const recurringDescription =
          recurringInterval === "month"
            ? `${creditsPerInterval} class credit${creditsPerInterval === 1 ? "" : "s"} every ${Number.isFinite(recurringIntervalCount) && recurringIntervalCount > 1 ? recurringIntervalCount : 1} month${recurringIntervalCount > 1 ? "s" : ""}.`
            : `${creditsPerInterval} class credit${creditsPerInterval === 1 ? "" : "s"} every ${Number.isFinite(recurringIntervalCount) && recurringIntervalCount > 1 ? recurringIntervalCount : 1} week${recurringIntervalCount > 1 ? "s" : ""}.`
        const plan = await upsertClientRecurringBookingPlan({
          studioId: studio.id,
          clientId,
          classTypeName: booking.classSession.classType.name,
          teacherName: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
          locationName: booking.classSession.location.name,
          locationId: booking.classSession.location.id,
          pricePerCycle: offerBaseAmount,
          currency: payment.currency,
          stripePaymentMethodId,
          stripeConnectedAccountId: runtime.accountScopeId,
          stripeProcessor: runtime.processor,
          stripeCustomerId,
          nextChargeAt,
          title: offerLabel,
          description: recurringDescription,
          billingInterval: recurringInterval === "month" ? "month" : "week",
          billingIntervalCount: Number.isFinite(recurringIntervalCount) && recurringIntervalCount > 0 ? recurringIntervalCount : 1,
          creditsPerInterval,
          currentIntervalStart,
          currentIntervalEnd: currentIntervalEnd || nextChargeAt || currentIntervalStart,
        })
        if (decision.creditGrantId) {
          await db.clientCreditGrant.update({
            where: { id: decision.creditGrantId },
            data: { clientBookingPlanId: plan.id },
          })
          await db.clientCreditLedger.updateMany({
            where: { clientCreditGrantId: decision.creditGrantId },
            data: { clientBookingPlanId: plan.id },
          })
        }
      }
    } catch (planError) {
      console.error("[BOOKING] Failed to sync client booking plan:", planError)
    }

    if (trackingCode) {
      const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || ""
      const userAgent = request.headers.get("user-agent") || ""
      const fingerprint = `${forwardedFor}|${userAgent}|${payment.id}`
      void trackSocialLinkConversion({
        studioId: studio.id,
        trackingCode,
        bookingId: booking.id,
        revenue: paymentAmount,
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
          amount: paymentAmount,
          status: booking.status
        },
        manageBookingUrl: buildStudioAccountUrl({ subdomain, requestOrigin: request.nextUrl.origin })
      })
      console.log(`[BOOKING] Email result:`, emailResult)
    } catch (err) {
      console.error('[BOOKING] Failed to send booking confirmation:', err)
    }

    for (const bookedSeat of decision.bookings || [booking]) {
      void scheduleAutomationJobsForBookingCreated(bookedSeat.id).catch((automationError) => {
        console.error("[BOOKING] Failed to schedule automation jobs:", automationError)
      })
    }

    return NextResponse.json({
      success: true,
      booking: {
        id: booking.id,
        ids: (decision.bookings || [booking]).map((bookedSeat) => bookedSeat.id),
        quantity: seatQuantity,
        className: booking.classSession.classType.name,
        date: booking.classSession.startTime,
        location: booking.classSession.location.name,
        teacher: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
        price: paymentAmount,
      },
    })
  } catch (error) {
    console.error("Error confirming payment:", error)
    return NextResponse.json({ error: "Failed to confirm payment" }, { status: 500 })
  }
}

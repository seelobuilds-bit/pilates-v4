import { NextRequest, NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { sendBookingConfirmationEmail } from "@/lib/email"
import { lockClassSession } from "@/lib/db-locks"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { trackSocialLinkConversion } from "@/lib/social-tracking"
import { setCustomerDefaultCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"
import {
  resyncClientBookingPlanAutomationsForClient,
  upsertClientPackAutoRenewPlan,
  upsertClientRecurringBookingPlan,
} from "@/lib/client-booking-plans"
import { buildStudioAccountUrl } from "@/lib/studio-links"
import {
  expireWaitlistHolds,
  getClassAvailabilityWithWaitlist,
  getValidWaitlistClaim,
} from "@/lib/waitlist"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { decrementClientCredit, grantClientCredits } from "@/lib/location-scoped-credits"
import { findBookingCashAllocationMinor } from "@/lib/booking-cash-allocation"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
  syncPaymentBackedClientPlan,
} from "@/lib/payment-refund-service"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { finalizeBookingPaymentSettlement } from "@/lib/booking-payment-settlement"
import { settleSucceededCreditPurchase } from "@/lib/credit-purchase-settlement"
import { parseCreditPurchaseStoredSettlementPlan } from "@/lib/credit-purchase-settlement-plan"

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

function bookingConfirmationRollbackOperationKey(paymentId: string) {
  return `booking-confirm:${paymentId}:rollback:v1`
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

    // Guest confirmations remain supported for existing public checkout links.
    // If a bearer token or client cookie is present, however, it must own the
    // exact Payment record that is about to create the booking.
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (decoded && decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid client session" }, { status: 401 })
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

    if (payment.stripePaymentIntentId !== paymentIntentId) {
      const intentPayment = await db.payment.findUnique({
        where: { stripePaymentIntentId: paymentIntentId },
      })

      if (!intentPayment || intentPayment.studioId !== studio.id) {
        return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
      }

      payment = intentPayment
    }

    if (decoded && decoded.clientId !== payment.clientId) {
      return NextResponse.json(
        {
          error: "This payment belongs to a different signed-in account.",
          code: "CLIENT_IDENTITY_CHANGED",
        },
        { status: 409 }
      )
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
    const receivedAmountMinor = paymentIntent.amount_received
    const intentCurrency = normalizeCurrencyCode(paymentIntent.currency)
    if (
      paymentIntent.id !== paymentIntentId ||
      paymentIntent.amount !== payment.amount ||
      !Number.isSafeInteger(receivedAmountMinor) ||
      receivedAmountMinor <= 0 ||
      receivedAmountMinor !== payment.amount ||
      intentCurrency !== normalizeCurrencyCode(payment.currency) ||
      paymentIntent.metadata.studioId !== studio.id ||
      clientId !== payment.clientId
    ) {
      return NextResponse.json(
        {
          error:
            "The confirmed Stripe amount or currency does not match the payment record. No booking or automatic refund was attempted.",
        },
        { status: 409 }
      )
    }
    const latestChargeId =
      typeof paymentIntent.latest_charge === "string"
        ? paymentIntent.latest_charge
        : paymentIntent.latest_charge?.id || null
    if (!latestChargeId) {
      return NextResponse.json(
        {
          error:
            "Stripe confirmed the payment without a charge reference. No booking or automatic refund was attempted.",
        },
        { status: 409 }
      )
    }

    let isHistoricalBackupResolution = false
    if (payment.bookingSettlementPlan) {
      try {
        isHistoricalBackupResolution =
          parseCreditPurchaseStoredSettlementPlan(payment.bookingSettlementPlan)
            .kind === "historical_backup_booking_resolution"
      } catch {
        // Ordinary booking settlement plans are parsed by their own canonical
        // finalizer below.
      }
    }
    if (isHistoricalBackupResolution) {
      const resolution = await settleSucceededCreditPurchase({
        paymentIntent,
        paymentId: payment.id,
        expectedStudioId: studio.id,
        expectedClientId: payment.clientId,
        processor: runtime.processor,
        accountScopeId: runtime.accountScopeId,
      })
      if (resolution.kind === "MANUAL_REVIEW") {
        return NextResponse.json(
          {
            error:
              "This previously resolved backup payment needs a manual safety review. No booking, credit, or refund was changed.",
            code: resolution.reason,
          },
          { status: 409 }
        )
      }
      if (resolution.kind !== "MANUALLY_RESOLVED") {
        return NextResponse.json(
          {
            error:
              "This payment does not match its historical resolution. No booking, credit, or refund was changed.",
            code: "HISTORICAL_RESOLUTION_MISMATCH",
          },
          { status: 409 }
        )
      }

      const resolvedBookings = await db.booking.findMany({
        where: { id: { in: resolution.bookingIds } },
        include: {
          classSession: {
            include: {
              classType: true,
              teacher: { include: { user: true } },
              location: true,
            },
          },
        },
        orderBy: [{ seatNumber: "asc" }, { id: "asc" }],
      })
      if (resolvedBookings.length !== resolution.bookingIds.length) {
        return NextResponse.json(
          {
            error:
              "The resolved booking set changed after validation. No new booking or refund was created.",
            code: "HISTORICAL_RESOLUTION_CHANGED",
          },
          { status: 409 }
        )
      }
      const booking = resolvedBookings[0]
      return NextResponse.json({
        success: true,
        booking: {
          id: booking.id,
          ids: resolvedBookings.map((entry) => entry.id),
          quantity: resolvedBookings.length,
          className: booking.classSession.classType.name,
          date: booking.classSession.startTime,
          location: booking.classSession.location.name,
          teacher: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
          price: paymentAmount,
        },
      })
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

    const syncPaymentBackedPlanForBooking = async (
      booking: {
        id: string
        classSession: {
          classType: { name: string }
          teacher: { user: { firstName: string; lastName: string } }
          location: { id: string; name: string }
        }
      },
      knownCreditGrantId: string | null
    ) => {
      const shouldSyncPack =
        bookingType === "pack" && autoRenewRequested && Boolean(stripePaymentMethodId)
      const shouldSyncMembership = bookingType === "recurring"
      if (!shouldSyncPack && !shouldSyncMembership) return

      try {
        const expectedGrant = {
          kind: bookingType === "recurring" ? ("MEMBERSHIP" as const) : ("PACK" as const),
          title: offerLabel,
          locationId: booking.classSession.location.id,
          bookingId: booking.id,
        }
        let creditGrantId = knownCreditGrantId
        if (!creditGrantId) {
          const replayGrants = await db.clientCreditGrant.findMany({
            where: {
              paymentId: payment.id,
              studioId: studio.id,
              clientId,
              kind: expectedGrant.kind,
              title: expectedGrant.title,
              locationId: expectedGrant.locationId,
              status: { in: ["ACTIVE", "USED"] },
              ledger: {
                some: {
                  bookingId: expectedGrant.bookingId,
                  paymentId: payment.id,
                  studioId: studio.id,
                  clientId,
                },
              },
            },
            orderBy: [{ grantedAt: "asc" }, { id: "asc" }],
            take: 2,
            select: { id: true },
          })
          if (replayGrants.length !== 1) {
            console.warn(
              `[BOOKING] Client plan was not synchronized: expected one payment-backed credit grant, found ${replayGrants.length}`
            )
            return
          }
          creditGrantId = replayGrants[0].id
        }

        if (bookingType === "pack" && stripePaymentMethodId) {
          const syncResult = await syncPaymentBackedClientPlan({
            paymentId: payment.id,
            creditGrantId,
            expectedGrant,
            syncPlan: (tx) =>
              upsertClientPackAutoRenewPlan(
                {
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
                    Number.isFinite(packExpiresAfterDays) && packExpiresAfterDays > 0
                      ? packExpiresAfterDays
                      : null,
                },
                { tx }
              ),
          })
          if (syncResult.kind === "SYNCED") {
            await resyncClientBookingPlanAutomationsForClient(studio.id, clientId)
          } else if (syncResult.kind === "SKIPPED") {
            console.warn(`[BOOKING] Auto-renew pack was not activated: ${syncResult.reason}`)
          }
          return
        }

        const creditsPerInterval =
          Number.isFinite(metadataCreditsPurchased) && metadataCreditsPurchased > 0
            ? metadataCreditsPurchased
            : creditsPurchased
        const recurringDescription =
          recurringInterval === "month"
            ? `${creditsPerInterval} class credit${creditsPerInterval === 1 ? "" : "s"} every ${Number.isFinite(recurringIntervalCount) && recurringIntervalCount > 1 ? recurringIntervalCount : 1} month${recurringIntervalCount > 1 ? "s" : ""}.`
            : `${creditsPerInterval} class credit${creditsPerInterval === 1 ? "" : "s"} every ${Number.isFinite(recurringIntervalCount) && recurringIntervalCount > 1 ? recurringIntervalCount : 1} week${recurringIntervalCount > 1 ? "s" : ""}.`
        const syncResult = await syncPaymentBackedClientPlan({
          paymentId: payment.id,
          creditGrantId,
          expectedGrant,
          syncPlan: (tx) =>
            upsertClientRecurringBookingPlan(
              {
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
                billingIntervalCount:
                  Number.isFinite(recurringIntervalCount) && recurringIntervalCount > 0
                    ? recurringIntervalCount
                    : 1,
                creditsPerInterval,
                currentIntervalStart,
                currentIntervalEnd: currentIntervalEnd || nextChargeAt || currentIntervalStart,
              },
              { tx }
            ),
        })
        if (syncResult.kind === "SYNCED") {
          await resyncClientBookingPlanAutomationsForClient(studio.id, clientId)
        } else if (syncResult.kind === "SKIPPED") {
          console.warn(`[BOOKING] Membership was not activated: ${syncResult.reason}`)
        }
      } catch (planError) {
        // Booking and payment confirmation remain successful. The plan write is
        // transactional, so a sync failure cannot leave a newly active orphan.
        console.error("[BOOKING] Failed to sync client booking plan:", planError)
      }
    }

    if (payment.bookingSettlementPlan) {
      const settlement = await finalizeBookingPaymentSettlement({
        paymentId: payment.id,
        provider: {
          paymentIntentId: paymentIntent.id,
          status: paymentIntent.status,
          amountMinor: paymentIntent.amount,
          amountReceivedMinor: paymentIntent.amount_received,
          currency: paymentIntent.currency,
          chargeId: latestChargeId,
          processor: runtime.processor,
          accountScopeId,
          settlementPlanHash:
            paymentIntent.metadata?.bookingSettlementPlanHash || null,
          paymentMethodId: stripePaymentMethodId,
          customerId: stripeCustomerId,
        },
      })

      if (
        settlement.kind === "PARTIAL_SETTLEMENT_CONFLICT" ||
        settlement.kind === "PAYMENT_STATE_CONFLICT"
      ) {
        return NextResponse.json(
          {
            error:
              settlement.kind === "PARTIAL_SETTLEMENT_CONFLICT"
                ? "This payment has only part of its expected booking set. No seats or refunds were changed; the studio must review it."
                : "This payment has conflicting booking or refund records. No new booking or refund was created.",
            code: settlement.kind,
          },
          { status: 409 }
        )
      }

      if (
        settlement.kind === "ROLLBACK" ||
        settlement.kind === "ROLLBACK_RETRY_REQUIRED"
      ) {
        const messageByReason: Record<string, string> = {
          DUPLICATE: "You have already booked this class",
          FULL: "Class is full",
          CLAIM_INVALID: "Waitlist claim is no longer available",
          INTRO_INELIGIBLE:
            "Sorry, intro offers are only available for your first booking.",
          STARTED: "This class has already started",
          NOT_FOUND: "Class not found",
          EXISTING_CREDIT_UNAVAILABLE:
            "A class credit selected at checkout is no longer available, so no places were booked",
          RENEWAL_PAYMENT_IDENTITY_MISSING:
            "Stripe did not return the saved-payment details required for this plan, so no places were booked",
        }
        const domainMessage =
          messageByReason[settlement.reason] || "The complete booking could not be created"
        if (settlement.kind === "ROLLBACK_RETRY_REQUIRED") {
          console.error("[BOOKING] Planned settlement rollback needs retry", {
            paymentId: payment.id,
            paymentRefundId: settlement.refundAttemptId,
            reason: settlement.reason,
            error: settlement.error,
          })
          return NextResponse.json(
            {
              error: `${domainMessage}. The refund is recorded but still needs Stripe confirmation.`,
              code: "ROLLBACK_REFUND_RETRY_REQUIRED",
              refundStatus: "REQUESTING",
            },
            { status: 502 }
          )
        }
        const refundMessage =
          settlement.refundStatus === "SUCCEEDED"
            ? "The payment has been refunded."
            : settlement.refundStatus === "PENDING" ||
                settlement.refundStatus === "REQUESTING"
              ? "The refund is pending with Stripe."
              : "The refund requires studio attention."
        return NextResponse.json(
          {
            error: `${domainMessage}. ${refundMessage}`,
            code: "BOOKING_SETTLEMENT_ROLLED_BACK",
            refundStatus: settlement.refundStatus,
          },
          { status: settlement.reason === "NOT_FOUND" ? 404 : 400 }
        )
      }

      const booking = settlement.booking
      await syncPaymentBackedPlanForBooking(booking, settlement.creditGrantId)

      if (settlement.kind === "BOOKED") {
        const trackingCode = paymentIntent.metadata?.trackingCode || null
        if (trackingCode) {
          const forwardedFor =
            request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || ""
          const userAgent = request.headers.get("user-agent") || ""
          const fingerprint = `${forwardedFor}|${userAgent}|${payment.id}`
          void trackSocialLinkConversion({
            studioId: studio.id,
            trackingCode,
            bookingId: booking.id,
            revenue: paymentAmount,
            fingerprint,
          }).catch((trackingError) => {
            console.error("[BOOKING] Failed to track social conversion:", trackingError)
          })
        }

        try {
          await sendBookingConfirmationEmail({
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
              timeZone:
                booking.classSession.timezone ||
                booking.classSession.location.timezone ||
                undefined,
              amount: paymentAmount,
              status: booking.status,
            },
            manageBookingUrl: buildStudioAccountUrl({
              subdomain,
              requestOrigin: request.nextUrl.origin,
            }),
          })
        } catch (emailError) {
          console.error("[BOOKING] Failed to send planned booking confirmation:", emailError)
        }

        for (const bookedSeat of settlement.bookings) {
          void scheduleAutomationJobsForBookingCreated(bookedSeat.id).catch(
            (automationError) => {
              console.error(
                "[BOOKING] Failed to schedule planned booking automation jobs:",
                automationError
              )
            }
          )
        }
      }

      return NextResponse.json({
        success: true,
        booking: {
          id: booking.id,
          ids: settlement.bookings.map((bookedSeat) => bookedSeat.id),
          quantity: settlement.bookings.length,
          className: booking.classSession.classType.name,
          date: booking.classSession.startTime,
          location: booking.classSession.location.name,
          teacher: `${booking.classSession.teacher.user.firstName} ${booking.classSession.teacher.user.lastName}`,
          price: paymentAmount,
        },
      })
    }

    let decision
    try {
      decision = await db.$transaction(async (tx) => {
      for (const id of [...classSessionIds].sort()) {
        await lockClassSession(tx, id)
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
      )
      const [
        currentPayment,
        paymentBookings,
        existingRollbackAttempt,
        committedRefunds,
      ] = await Promise.all([
        tx.payment.findUnique({ where: { id: payment.id } }),
        tx.booking.findMany({
          where: { paymentId: payment.id },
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
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
        tx.paymentRefund.findFirst({
          where: {
            paymentId: payment.id,
            source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          },
          orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
        }),
        tx.paymentRefund.findMany({
          where: {
            paymentId: payment.id,
            status: {
              in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
            },
          },
          select: { id: true },
        }),
      ])
      if (!currentPayment) throw new Error("Payment disappeared during confirmation")

      const invalidPaymentBooking = paymentBookings.some(
        (entry) =>
          entry.studioId !== studio.id ||
          entry.clientId !== clientId ||
          !classSessionIds.includes(entry.classSessionId)
      )
      const hasConflictingCommittedRefund = committedRefunds.some(
        (refund) => refund.id !== existingRollbackAttempt?.id
      )
      if (
        invalidPaymentBooking ||
        hasConflictingCommittedRefund ||
        (existingRollbackAttempt && paymentBookings.length > 0)
      ) {
        return { kind: "PAYMENT_STATE_CONFLICT" as const }
      }

      if (existingRollbackAttempt) {
        const reservation = await reservePaymentRefundAttempt(tx, {
          paymentId: payment.id,
          amountMinor: existingRollbackAttempt.amountMinor,
          operationKey: existingRollbackAttempt.operationKey,
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          reason: existingRollbackAttempt.reason,
        })
        return {
          kind: "ROLLBACK_RESERVED" as const,
          refundAttemptId: reservation.attempt.id,
          originalReason: existingRollbackAttempt.reason,
        }
      }

      const fulfilledPaymentBooking = paymentBookings.find(
        (entry) => entry.status !== "CANCELLED"
      )
      if (fulfilledPaymentBooking) {
        if (currentPayment.status === "REFUNDED") {
          return { kind: "PAYMENT_STATE_CONFLICT" as const }
        }
        return {
          kind: "ALREADY_BOOKED" as const,
          booking: fulfilledPaymentBooking,
        }
      }
      if (
        paymentBookings.length > 0 ||
        currentPayment.status === "REFUNDED" ||
        currentPayment.status === "PARTIALLY_REFUNDED"
      ) {
        return { kind: "PAYMENT_ALREADY_CONSUMED" as const }
      }

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCEEDED",
          stripeChargeId: latestChargeId,
          stripePaymentIntentId: paymentIntentId,
          stripeConnectedAccountId: runtime.accountScopeId,
          stripeProcessor: runtime.processor,
        },
      })

      const reserveRollback = async (reason: string) => {
        const reservation = await reservePaymentRefundAttempt(tx, {
          paymentId: payment.id,
          amountMinor: receivedAmountMinor,
          operationKey: bookingConfirmationRollbackOperationKey(payment.id),
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          reason,
        })
        return {
          kind: "ROLLBACK_RESERVED" as const,
          refundAttemptId: reservation.attempt.id,
          originalReason: reason,
        }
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
        return reserveRollback("NOT_FOUND")
      }

      if (orderedClassSessions.some((session) => new Date(session.startTime) < new Date())) {
        return reserveRollback("STARTED")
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
        return reserveRollback("CLAIM_INVALID")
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
          return reserveRollback("DUPLICATE")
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
          return reserveRollback("INTRO_INELIGIBLE")
        }
      }

      for (const session of orderedClassSessions) {
        const availability = await getClassAvailabilityWithWaitlist(tx, session.id, {
          ignoreWaitlistId: validWaitlistClaim?.id || null,
        })
        if (!availability || availability.spotsLeft < quantityForSession(session.id)) {
          return reserveRollback("FULL")
        }
      }

      const bookingGroupId = totalBookedSeats > 1 ? `bg_${randomUUID().replace(/-/g, "")}` : null
      const bookings = []
      let globalSeatIndex = 0
      for (const session of orderedClassSessions) {
        const sessionQuantity = quantityForSession(session.id)
        for (let seatIndex = 0; seatIndex < sessionQuantity; seatIndex += 1) {
          globalSeatIndex += 1
          const isCreditFundedSeat =
            bookingType === "single"
              ? globalSeatIndex <= existingCreditsApplied
              : globalSeatIndex <= creditsPurchased + existingCreditsApplied
          const persistedCashAmountMinor = findBookingCashAllocationMinor(
            payment.bookingCashAllocations,
            session.id,
            seatIndex + 1
          )
          const cashPaidAmountMinor =
            persistedCashAmountMinor ??
            (isCreditFundedSeat
              ? 0
              : totalBookedSeats === 1
                ? Math.trunc(payment.amount)
                : null)
          const booking = await tx.booking.create({
            data: {
              clientId,
              classSessionId: session.id,
              studioId: studio.id,
              status: "CONFIRMED",
              paymentId: payment.id,
              paidAmount: unitBookingAmount,
              cashPaidAmountMinor,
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

      // A transaction error can be an ambiguous commit result. Re-acquire the
      // same locks and prove whether the booking committed before reserving any
      // refund; otherwise a successful booking could be refunded in full.
      decision = await db.$transaction(async (tx) => {
        for (const id of [...classSessionIds].sort()) {
          await lockClassSession(tx, id)
        }
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
        )

        const [
          currentPayment,
          paymentBookings,
          existingRollbackAttempt,
          committedRefunds,
        ] = await Promise.all([
          tx.payment.findUnique({ where: { id: payment.id } }),
          tx.booking.findMany({
            where: { paymentId: payment.id },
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
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          }),
          tx.paymentRefund.findFirst({
            where: {
              paymentId: payment.id,
              source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            },
            orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
          }),
          tx.paymentRefund.findMany({
            where: {
              paymentId: payment.id,
              status: {
                in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
              },
            },
            select: { id: true },
          }),
        ])

        if (!currentPayment) {
          return { kind: "PAYMENT_STATE_CONFLICT" as const }
        }

        const invalidPaymentBooking = paymentBookings.some(
          (entry) =>
            entry.studioId !== studio.id ||
            entry.clientId !== clientId ||
            !classSessionIds.includes(entry.classSessionId)
        )
        const hasConflictingCommittedRefund = committedRefunds.some(
          (refund) => refund.id !== existingRollbackAttempt?.id
        )
        if (
          invalidPaymentBooking ||
          hasConflictingCommittedRefund ||
          (existingRollbackAttempt && paymentBookings.length > 0)
        ) {
          return { kind: "PAYMENT_STATE_CONFLICT" as const }
        }

        const fulfilledPaymentBooking = paymentBookings.find(
          (entry) => entry.status !== "CANCELLED"
        )
        if (fulfilledPaymentBooking) {
          if (currentPayment.status === "REFUNDED") {
            return { kind: "PAYMENT_STATE_CONFLICT" as const }
          }
          return {
            kind: "ALREADY_BOOKED" as const,
            booking: fulfilledPaymentBooking,
          }
        }

        if (paymentBookings.length > 0) {
          return { kind: "PAYMENT_ALREADY_CONSUMED" as const }
        }

        if (existingRollbackAttempt) {
          const reservation = await reservePaymentRefundAttempt(tx, {
            paymentId: payment.id,
            amountMinor: existingRollbackAttempt.amountMinor,
            operationKey: existingRollbackAttempt.operationKey,
            source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
            reason: existingRollbackAttempt.reason,
          })
          return {
            kind: "ROLLBACK_RESERVED" as const,
            refundAttemptId: reservation.attempt.id,
            originalReason: existingRollbackAttempt.reason,
          }
        }

        if (
          currentPayment.status === "REFUNDED" ||
          currentPayment.status === "PARTIALLY_REFUNDED"
        ) {
          return { kind: "PAYMENT_ALREADY_CONSUMED" as const }
        }

        const reservation = await reservePaymentRefundAttempt(tx, {
          paymentId: payment.id,
          amountMinor: receivedAmountMinor,
          operationKey: bookingConfirmationRollbackOperationKey(payment.id),
          source: PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
          reason: "CREATION_ERROR",
        })
        return {
          kind: "ROLLBACK_RESERVED" as const,
          refundAttemptId: reservation.attempt.id,
          originalReason: "CREATION_ERROR",
        }
      }, {
        maxWait: 10000,
        timeout: 30000,
      })
    }

    if (decision.kind === "ALREADY_BOOKED") {
      await syncPaymentBackedPlanForBooking(decision.booking, null)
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

    if (decision.kind === "PAYMENT_STATE_CONFLICT") {
      return NextResponse.json(
        { error: "This payment has conflicting booking and refund records. No new booking was created." },
        { status: 409 }
      )
    }

    if (decision.kind === "PAYMENT_ALREADY_CONSUMED") {
      return NextResponse.json(
        { error: "This payment has already been used or refunded and cannot create another booking." },
        { status: 409 }
      )
    }

    if (decision.kind === "ROLLBACK_RESERVED") {
      const messageByReason: Record<string, string> = {
        DUPLICATE: "You have already booked this class",
        FULL: "Class is full",
        CLAIM_INVALID: "Waitlist claim is no longer available",
        INTRO_INELIGIBLE: "Sorry, intro offers are only available for your first booking.",
        STARTED: "This class has already started",
        NOT_FOUND: "Class not found",
        CREATION_ERROR: "The booking could not be created",
      }
      const reason = decision.originalReason || "CREATION_ERROR"
      const domainMessage = messageByReason[reason] || "The booking could not be created"
      try {
        const refund = await executeReservedPaymentRefund(decision.refundAttemptId)
        const refundMessage =
          refund.attempt.status === "SUCCEEDED"
            ? "The payment has been refunded."
            : refund.attempt.status === "PENDING" || refund.attempt.status === "REQUESTING"
              ? "The automatic refund is pending with Stripe."
              : "The automatic refund requires manual attention."
        return NextResponse.json(
          {
            error: `${domainMessage}. ${refundMessage}`,
            refundStatus: refund.attempt.status,
          },
          { status: reason === "NOT_FOUND" ? 404 : 400 }
        )
      } catch (refundError) {
        console.error("[BOOKING] Reserved rollback refund failed:", refundError)
        return NextResponse.json(
          {
            error: `${domainMessage}. The automatic refund needs manual attention.`,
            refundStatus: "FAILED",
          },
          { status: 500 }
        )
      }
    }

    const booking = decision.booking
    const trackingCode = paymentIntent.metadata?.trackingCode || null
    await syncPaymentBackedPlanForBooking(booking, decision.creditGrantId)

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

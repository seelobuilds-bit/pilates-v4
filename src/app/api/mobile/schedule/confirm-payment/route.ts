import { NextRequest, NextResponse } from "next/server"
import { isClientIntroEligible, loadIntroOfferEligibility } from "@/lib/intro-offer-eligibility"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { lockClassSession } from "@/lib/db-locks"
import { PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  normalizeStripeProcessor,
} from "@/lib/stripe-payment-processor"
import { decrementClientCredit, grantClientCredits } from "@/lib/location-scoped-credits"
import {
  resyncClientBookingPlanAutomationsForClient,
  upsertClientPackAutoRenewPlan,
  upsertClientRecurringBookingPlan,
} from "@/lib/client-booking-plans"
import { findBookingCashAllocationMinor } from "@/lib/booking-cash-allocation"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
  syncPaymentBackedClientPlan,
} from "@/lib/payment-refund-service"
import { dateLocaleFor } from "@/lib/date-locale"

function formatStartTime(value: Date) {
  return new Intl.DateTimeFormat(dateLocaleFor(), {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(value)
}

function bookingConfirmationRollbackOperationKey(paymentId: string) {
  return `booking-confirm:${paymentId}:rollback:v1`
}

const COMMITTED_PAYMENT_REFUND_STATUSES = new Set([
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
])

function isExactBookingConfirmationRollback(
  refund: { source: string; operationKey: string },
  paymentId: string
) {
  return (
    refund.source === PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK &&
    refund.operationKey === bookingConfirmationRollbackOperationKey(paymentId)
  )
}

function hasCommittedConflictingPaymentRefund(
  refunds: ReadonlyArray<{ status: string; source: string; operationKey: string }>,
  paymentId: string
) {
  return refunds.some(
    (refund) =>
      COMMITTED_PAYMENT_REFUND_STATUSES.has(refund.status) &&
      !isExactBookingConfirmationRollback(refund, paymentId)
  )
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
      return NextResponse.json({ error: "Only clients can confirm bookings" }, { status: 403 })
    }

    const body = await request.json().catch(() => ({}))
    const paymentIntentId = String(body?.paymentIntentId || "").trim()
    const paymentId = String(body?.paymentId || "").trim()

    if (!paymentIntentId || !paymentId) {
      return NextResponse.json({ error: "paymentIntentId and paymentId are required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: {
        id: true,
        subdomain: true,
        ownerId: true,
        stripeAccountId: true,
        locationScopedCreditsEnabled: true,
      },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const clientId = decoded.clientId || decoded.sub
    let payment = await db.payment.findFirst({
      where: {
        id: paymentId,
        studioId: studio.id,
        clientId,
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        provider: true,
        providerAccountId: true,
        providerTransactionId: true,
        stripePaymentIntentId: true,
        stripeConnectedAccountId: true,
        stripeProcessor: true,
        bookingCashAllocations: true,
      },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }

    if (payment.stripePaymentIntentId !== paymentIntentId) {
      const intentPayment = await db.payment.findFirst({
        where: {
          stripePaymentIntentId: paymentIntentId,
          studioId: studio.id,
          clientId,
        },
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          provider: true,
          providerAccountId: true,
          providerTransactionId: true,
          stripePaymentIntentId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          bookingCashAllocations: true,
        },
      })

      if (!intentPayment) {
        return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
      }

      payment = intentPayment
    }

    // This endpoint is the legacy Stripe PaymentSheet confirmation path only.
    // Provider-neutral checkouts are confirmed through their pinned operation
    // and canonical provider status so a client can never reinterpret another
    // provider/account transaction as a Stripe PaymentIntent.
    if (
      payment.provider ||
      payment.providerAccountId ||
      payment.providerTransactionId
    ) {
      return NextResponse.json(
        {
          error: "Use provider checkout confirmation for this payment.",
          code: "PROVIDER_CHECKOUT_CONFIRMATION_REQUIRED",
        },
        { status: 409 }
      )
    }

    const accountScopeId = payment.stripeConnectedAccountId || studio.stripeAccountId
    if (!accountScopeId) {
      return NextResponse.json({ error: "Payment account not found" }, { status: 400 })
    }

    const stripeProcessor = normalizeStripeProcessor(payment.stripeProcessor)
    const runtime = getStripeRuntime(stripeProcessor, accountScopeId)
    const paymentIntent = await runtime.stripe.paymentIntents.retrieve(
      paymentIntentId,
      { expand: ["latest_charge"] },
      getStripeRequestOptions(runtime)
    )

    if (paymentIntent.status !== "succeeded") {
      return NextResponse.json(
        { error: "Payment not completed", status: paymentIntent.status },
        { status: 400 }
      )
    }

    const intentClassSessionId = paymentIntent.metadata?.classSessionId || ""
    const intentClientId = paymentIntent.metadata?.clientId || ""
    const metadataCreditsPurchased = Number.parseInt(paymentIntent.metadata?.creditsPurchased || "1", 10)
    const creditsPurchased =
      Number.isFinite(metadataCreditsPurchased) && metadataCreditsPurchased > 0
        ? metadataCreditsPurchased
        : 1
    const bookingType = paymentIntent.metadata?.bookingType || "single"
    if (!["intro", "single", "recurring", "pack"].includes(bookingType)) {
      return NextResponse.json(
        { error: "Payment booking type is invalid" },
        { status: 400 }
      )
    }
    const autoRenewRequested = paymentIntent.metadata?.autoRenew === "true"
    const offerLabel =
      paymentIntent.metadata?.offerLabel || (bookingType === "recurring" ? "Membership" : "Class pack")
    const recurringInterval = paymentIntent.metadata?.recurringInterval || null
    const recurringIntervalCount = Number.parseInt(paymentIntent.metadata?.recurringIntervalCount || "1", 10)
    const normalizedRecurringIntervalCount =
      Number.isFinite(recurringIntervalCount) && recurringIntervalCount > 0 ? recurringIntervalCount : 1
    const creditsPerIntervalRaw = Number.parseInt(
      paymentIntent.metadata?.creditsPerInterval || String(creditsPurchased),
      10
    )
    const creditsPerInterval =
      Number.isFinite(creditsPerIntervalRaw) && creditsPerIntervalRaw > 0 ? creditsPerIntervalRaw : creditsPurchased
    const packExpiresAfterDaysRaw = Number.parseInt(paymentIntent.metadata?.packExpiresAfterDays || "", 10)
    const packExpiresAfterDays =
      Number.isFinite(packExpiresAfterDaysRaw) && packExpiresAfterDaysRaw > 0 ? packExpiresAfterDaysRaw : null
    const currentIntervalStartRaw = paymentIntent.metadata?.currentIntervalStart || null
    const currentIntervalStart =
      currentIntervalStartRaw && !Number.isNaN(new Date(currentIntervalStartRaw).getTime())
        ? new Date(currentIntervalStartRaw)
        : new Date()
    const currentIntervalEndRaw = paymentIntent.metadata?.currentIntervalEnd || null
    let currentIntervalEnd =
      currentIntervalEndRaw && !Number.isNaN(new Date(currentIntervalEndRaw).getTime())
        ? new Date(currentIntervalEndRaw)
        : null
    if (!currentIntervalEnd && bookingType === "recurring") {
      currentIntervalEnd = new Date(currentIntervalStart)
      if (recurringInterval === "month") {
        currentIntervalEnd.setMonth(currentIntervalEnd.getMonth() + normalizedRecurringIntervalCount)
      } else {
        currentIntervalEnd.setDate(currentIntervalEnd.getDate() + normalizedRecurringIntervalCount * 7)
      }
    }
    const nextChargeAtRaw = paymentIntent.metadata?.nextChargeAt || null
    const nextChargeAt =
      nextChargeAtRaw && !Number.isNaN(new Date(nextChargeAtRaw).getTime()) ? new Date(nextChargeAtRaw) : null
    const stripePaymentMethodId =
      typeof paymentIntent.payment_method === "string"
        ? paymentIntent.payment_method
        : paymentIntent.payment_method?.id || null
    const stripeCustomerId =
      typeof paymentIntent.customer === "string" ? paymentIntent.customer : paymentIntent.customer?.id || null
    if (
      !intentClassSessionId ||
      intentClientId !== clientId ||
      paymentIntent.metadata?.studioId !== studio.id
    ) {
      return NextResponse.json({ error: "Payment booking metadata is invalid" }, { status: 400 })
    }
    const receivedAmountMinor = paymentIntent.amount_received
    if (
      paymentIntent.id !== paymentIntentId ||
      paymentIntent.amount !== payment.amount ||
      !Number.isSafeInteger(receivedAmountMinor) ||
      receivedAmountMinor <= 0 ||
      receivedAmountMinor !== payment.amount ||
      normalizeCurrencyCode(paymentIntent.currency) !== normalizeCurrencyCode(payment.currency)
    ) {
      return NextResponse.json(
        {
          error:
            "The confirmed Stripe amount or currency does not match the payment record. No booking or automatic refund was attempted.",
        },
        { status: 409 }
      )
    }
    const latestCharge =
      typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
        ? paymentIntent.latest_charge
        : null
    const latestChargeId =
      typeof paymentIntent.latest_charge === "string"
        ? paymentIntent.latest_charge
        : latestCharge?.id || null
    if (!latestChargeId) {
      return NextResponse.json(
        {
          error:
            "Stripe confirmed the payment without a charge reference. No booking or automatic refund was attempted.",
        },
        { status: 409 }
      )
    }

    const syncPaymentBackedPlanForBooking = async (
      booking: { id: string },
      classSession: {
        classType: { name: string }
        teacher: { user: { firstName: string; lastName: string } }
        location: { id: string; name: string }
      },
      knownCreditGrantId: string | null
    ) => {
      const shouldSyncPack =
        bookingType === "pack" && autoRenewRequested && Boolean(stripePaymentMethodId)
      const shouldSyncMembership =
        bookingType === "recurring" &&
        Boolean(stripePaymentMethodId) &&
        Boolean(stripeCustomerId)
      if (!shouldSyncPack && !shouldSyncMembership) return

      try {
        const expectedGrant = {
          kind: bookingType === "recurring" ? ("MEMBERSHIP" as const) : ("PACK" as const),
          title: offerLabel,
          locationId: classSession.location.id,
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
              `Mobile client plan was not synchronized: expected one payment-backed credit grant, found ${replayGrants.length}`
            )
            return
          }
          creditGrantId = replayGrants[0].id
        }

        const paymentAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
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
                  classTypeName: classSession.classType.name,
                  teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
                  locationName: classSession.location.name,
                  locationId: classSession.location.id,
                  creditsPerRenewal: creditsPurchased,
                  pricePerCycle: paymentAmount,
                  currency: payment.currency,
                  stripePaymentMethodId,
                  stripeConnectedAccountId: accountScopeId,
                  stripeProcessor,
                  stripeCustomerId,
                  expiresAfterDays: packExpiresAfterDays || undefined,
                },
                { tx }
              ),
          })
          if (syncResult.kind === "SYNCED") {
            await resyncClientBookingPlanAutomationsForClient(studio.id, clientId)
          } else if (syncResult.kind === "SKIPPED") {
            console.warn(`Mobile auto-renew pack was not activated: ${syncResult.reason}`)
          }
          return
        }

        if (!stripePaymentMethodId || !stripeCustomerId) return
        const intervalCount = normalizedRecurringIntervalCount
        const intervalUnit = recurringInterval === "month" ? "month" : "week"
        const intervalEnd = currentIntervalEnd || nextChargeAt || currentIntervalStart
        const syncResult = await syncPaymentBackedClientPlan({
          paymentId: payment.id,
          creditGrantId,
          expectedGrant,
          syncPlan: (tx) =>
            upsertClientRecurringBookingPlan(
              {
                studioId: studio.id,
                clientId,
                classTypeName: classSession.classType.name,
                teacherName: `${classSession.teacher.user.firstName} ${classSession.teacher.user.lastName}`,
                locationName: classSession.location.name,
                locationId: classSession.location.id,
                pricePerCycle: paymentAmount,
                currency: payment.currency,
                stripePaymentMethodId,
                stripeCustomerId,
                stripeConnectedAccountId: accountScopeId,
                stripeProcessor,
                billingInterval: intervalUnit,
                billingIntervalCount: intervalCount,
                creditsPerInterval,
                currentIntervalStart,
                currentIntervalEnd: intervalEnd,
                nextChargeAt: nextChargeAt || intervalEnd,
                title: offerLabel,
                description: `${creditsPerInterval} class credit${creditsPerInterval === 1 ? "" : "s"} every ${intervalCount} ${intervalUnit}${intervalCount > 1 ? "s" : ""}.`,
              },
              { tx }
            ),
        })
        if (syncResult.kind === "SYNCED") {
          await resyncClientBookingPlanAutomationsForClient(studio.id, clientId)
        } else if (syncResult.kind === "SKIPPED") {
          console.warn(`Mobile membership was not activated: ${syncResult.reason}`)
        }
      } catch (planError) {
        // Booking and payment confirmation remain successful. The plan write is
        // transactional, so a sync failure cannot leave a newly active orphan.
        console.error("Failed to sync mobile booking plan:", planError)
      }
    }

    let decision
    try {
      decision = await db.$transaction(async (tx) => {
      await lockClassSession(tx, intentClassSessionId)
      await tx.$queryRaw(
        Prisma.sql`
          SELECT id
          FROM "Booking"
          WHERE "classSessionId" = ${intentClassSessionId}
            AND ("clientId" = ${clientId} OR "paymentId" = ${payment.id})
          ORDER BY id
          FOR UPDATE
        `
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
      )
      const [currentPayment, paymentBookings, paymentRefunds] = await Promise.all([
        tx.payment.findUnique({ where: { id: payment.id } }),
        tx.booking.findMany({
          where: { paymentId: payment.id },
          select: {
            id: true,
            status: true,
            studioId: true,
            clientId: true,
            classSessionId: true,
          },
        }),
        tx.paymentRefund.findMany({
          where: {
            paymentId: payment.id,
          },
          orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
        }),
      ])
      if (!currentPayment) throw new Error("Payment disappeared during confirmation")
      const existingRollbackAttempt = paymentRefunds.find((refund) =>
        isExactBookingConfirmationRollback(refund, currentPayment.id)
      )
      const paymentHasRefundConflict =
        currentPayment.status === "REFUNDED" ||
        currentPayment.status === "PARTIALLY_REFUNDED" ||
        hasCommittedConflictingPaymentRefund(paymentRefunds, currentPayment.id)
      if (
        paymentBookings.some(
          (entry) =>
            entry.studioId !== studio.id ||
            entry.clientId !== clientId ||
            entry.classSessionId !== intentClassSessionId
        )
      ) {
        return { kind: "PAYMENT_STATE_CONFLICT" as const }
      }
      if (existingRollbackAttempt) {
        if (paymentBookings.length > 0) {
          await tx.booking.updateMany({
            where: {
              id: { in: paymentBookings.map((booking) => booking.id) },
              status: { in: ["PENDING", "CONFIRMED"] },
            },
            data: {
              status: "CANCELLED",
              cancelledAt: new Date(),
              cancellationReason:
                "Payment confirmation stopped because its refund rollback is committed",
            },
          })
        }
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
      if (paymentHasRefundConflict) {
        if (paymentBookings.length > 0) {
          await tx.booking.updateMany({
            where: {
              id: { in: paymentBookings.map((booking) => booking.id) },
              status: { in: ["PENDING", "CONFIRMED"] },
            },
            data: {
              status: "CANCELLED",
              cancelledAt: new Date(),
              cancellationReason:
                "Payment confirmation stopped because a refund is committed",
            },
          })
        }
        return { kind: "PAYMENT_ALREADY_CONSUMED" as const }
      }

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

      const classSession = await tx.classSession.findFirst({
        where: {
          id: intentClassSessionId,
          studioId: studio.id,
        },
        include: {
          classType: true,
          location: true,
          teacher: {
            include: {
              user: true,
            },
          },
        },
      })

      if (!classSession) {
        return reserveRollback("NOT_FOUND")
      }

      if (classSession.startTime < new Date()) {
        return reserveRollback("STARTED")
      }

      const activeBookingCount = await tx.booking.count({
        where: {
          classSessionId: classSession.id,
          status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] },
        },
      })

      const existingBooking = await tx.booking.findFirst({
        where: {
          clientId,
          classSessionId: classSession.id,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
        },
        select: { id: true, status: true, paymentId: true },
      })

      if (existingBooking) {
        if (existingBooking.paymentId === payment.id) {
          if (currentPayment.status === "REFUNDED") {
            return { kind: "PAYMENT_STATE_CONFLICT" as const }
          }
          return {
            kind: "BOOKED" as const,
            booking: existingBooking,
            classSession,
            creditGrantId: null,
            paymentReplay: true,
          }
        }
        return reserveRollback("DUPLICATE")
      }

      if (paymentBookings.length > 0) {
        return { kind: "PAYMENT_ALREADY_CONSUMED" as const }
      }

      if (bookingType === "intro") {
        const introRule = await loadIntroOfferEligibility(tx, studio.id)
        if (!(await isClientIntroEligible(tx, { studioId: studio.id, clientId, rule: introRule, excludePaymentId: currentPayment.id }))) {
          return reserveRollback("INTRO_INELIGIBLE")
        }
      }

      if (activeBookingCount >= classSession.capacity) {
        return reserveRollback("FULL")
      }
      if (
        currentPayment.status === "REFUNDED" ||
        currentPayment.status === "PARTIALLY_REFUNDED"
      ) {
        return { kind: "PAYMENT_ALREADY_CONSUMED" as const }
      }

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCEEDED",
          stripePaymentIntentId: paymentIntent.id,
          stripeChargeId: latestChargeId,
          stripeConnectedAccountId: accountScopeId,
          stripeProcessor,
          receiptUrl: latestCharge?.receipt_url || null,
          failureMessage: null,
        },
      })

      const paidAmount = toMajorCurrencyAmount(payment.amount, payment.currency) / creditsPurchased
      const persistedCashAmountMinor = findBookingCashAllocationMinor(
        payment.bookingCashAllocations,
        classSession.id,
        1
      )
      const cashPaidAmountMinor =
        persistedCashAmountMinor ??
        (bookingType === "single" ? Math.trunc(payment.amount) : 0)
      const booking = await tx.booking.create({
        data: {
          studioId: studio.id,
          clientId,
          classSessionId: classSession.id,
          status: "CONFIRMED",
          paidAmount,
          cashPaidAmountMinor,
          paymentId: payment.id,
        },
        select: { id: true, status: true, paymentId: true },
      })

      let creditGrantId: string | null = null
      if (
        bookingType === "pack" ||
        bookingType === "recurring" ||
        bookingType === "intro"
      ) {
        const packExpiresAt =
          (bookingType === "pack" || bookingType === "intro") &&
          packExpiresAfterDays
            ? new Date(Date.now() + packExpiresAfterDays * 24 * 60 * 60 * 1000)
            : null
        const grant = await grantClientCredits(tx, {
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
            amountPaid: toMajorCurrencyAmount(payment.amount, payment.currency),
            currency: payment.currency,
          },
        })
        creditGrantId = grant.grantId

        const credit = await decrementClientCredit(tx, {
          studio,
          studioId: studio.id,
          clientId,
          locationId: classSession.location.id,
          ledger: {
            reason: bookingType === "recurring" ? "membership_booking" : "pack_booking",
            source: "mobile_payment_sheet_booking",
            bookingId: booking.id,
            paymentId: payment.id,
          },
        })
        if (!credit.ok) {
          throw new Error("Credit could not be applied to this booking")
        }
      }

      return {
        kind: "BOOKED" as const,
        booking,
        classSession,
        creditGrantId,
        paymentReplay: false,
      }
      })
    } catch (bookingError) {
      console.error("Mobile payment succeeded but booking creation failed:", bookingError)

      // A transaction error can be an ambiguous commit result. Re-acquire the
      // capacity and payment locks before deciding whether a refund is safe.
      decision = await db.$transaction(async (tx) => {
        await lockClassSession(tx, intentClassSessionId)
        await tx.$queryRaw(
          Prisma.sql`
            SELECT id
            FROM "Booking"
            WHERE "classSessionId" = ${intentClassSessionId}
              AND ("clientId" = ${clientId} OR "paymentId" = ${payment.id})
            ORDER BY id
            FOR UPDATE
          `
        )
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
        )

        const [currentPayment, paymentBookings, paymentRefunds, classSession] =
          await Promise.all([
            tx.payment.findUnique({ where: { id: payment.id } }),
            tx.booking.findMany({
              where: { paymentId: payment.id },
              select: {
                id: true,
                status: true,
                studioId: true,
                clientId: true,
                classSessionId: true,
                paymentId: true,
              },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            }),
            tx.paymentRefund.findMany({
              where: {
                paymentId: payment.id,
              },
              orderBy: [{ attemptNumber: "desc" }, { createdAt: "desc" }],
            }),
            tx.classSession.findFirst({
              where: {
                id: intentClassSessionId,
                studioId: studio.id,
              },
              include: {
                classType: true,
                location: true,
                teacher: { include: { user: true } },
              },
            }),
          ])

        if (!currentPayment) {
          return { kind: "PAYMENT_STATE_CONFLICT" as const }
        }
        const existingRollbackAttempt = paymentRefunds.find((refund) =>
          isExactBookingConfirmationRollback(refund, currentPayment.id)
        )
        const paymentHasRefundConflict =
          currentPayment.status === "REFUNDED" ||
          currentPayment.status === "PARTIALLY_REFUNDED" ||
          hasCommittedConflictingPaymentRefund(paymentRefunds, currentPayment.id)

        const invalidPaymentBooking = paymentBookings.some(
          (entry) =>
            entry.studioId !== studio.id ||
            entry.clientId !== clientId ||
            entry.classSessionId !== intentClassSessionId
        )
        if (invalidPaymentBooking) {
          return { kind: "PAYMENT_STATE_CONFLICT" as const }
        }

        if (existingRollbackAttempt) {
          if (paymentBookings.length > 0) {
            await tx.booking.updateMany({
              where: {
                id: { in: paymentBookings.map((booking) => booking.id) },
                status: { in: ["PENDING", "CONFIRMED"] },
              },
              data: {
                status: "CANCELLED",
                cancelledAt: new Date(),
                cancellationReason:
                  "Payment confirmation stopped because its refund rollback is committed",
              },
            })
          }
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

        if (paymentHasRefundConflict) {
          if (paymentBookings.length > 0) {
            await tx.booking.updateMany({
              where: {
                id: { in: paymentBookings.map((booking) => booking.id) },
                status: { in: ["PENDING", "CONFIRMED"] },
              },
              data: {
                status: "CANCELLED",
                cancelledAt: new Date(),
                cancellationReason:
                  "Payment confirmation stopped because a refund is committed",
              },
            })
          }
          return { kind: "PAYMENT_ALREADY_CONSUMED" as const }
        }

        const fulfilledPaymentBooking = paymentBookings.find(
          (entry) => entry.status !== "CANCELLED" && entry.status !== "NO_SHOW"
        )
        if (fulfilledPaymentBooking) {
          if (!classSession || currentPayment.status === "REFUNDED") {
            return { kind: "PAYMENT_STATE_CONFLICT" as const }
          }
          return {
            kind: "BOOKED" as const,
            booking: fulfilledPaymentBooking,
            classSession,
            creditGrantId: null,
            paymentReplay: true,
          }
        }

        if (paymentBookings.length > 0) {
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
        FULL: "Class is full",
        DUPLICATE: "You are already booked in this class",
        STARTED: "Cannot book a class in the past",
        NOT_FOUND: "Class session not found",
      }
      const reason = decision.originalReason || "NOT_FOUND"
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
          { status: reason === "NOT_FOUND" ? 404 : reason === "STARTED" ? 400 : 409 }
        )
      } catch (refundError) {
        console.error("Mobile booking payment refund failed:", refundError)
        return NextResponse.json(
          {
            error: `${domainMessage}. The automatic refund needs manual attention.`,
            refundStatus: "FAILED",
          },
          { status: 500 }
        )
      }
    }

    await syncPaymentBackedPlanForBooking(
      decision.booking,
      decision.classSession,
      decision.creditGrantId
    )

    if (decision.paymentReplay) {
      return NextResponse.json({
        success: true,
        bookingId: decision.booking.id,
        status: decision.booking.status,
        chargedCardOnFile: false,
        paymentId: payment.id,
        replay: true,
      })
    }

    void scheduleAutomationJobsForBookingCreated(decision.booking.id).catch((automationError) => {
      console.error("Failed to schedule automation jobs for mobile payment booking:", automationError)
    })

    try {
      const targetUserIds = Array.from(new Set([studio.ownerId, decision.classSession.teacher.userId]))
      await sendMobilePushNotification({
        studioId: studio.id,
        userIds: targetUserIds,
        category: "BOOKINGS",
        title: "New class booking",
        body: `${decision.classSession.classType.name} booked (${formatStartTime(decision.classSession.startTime)})`,
        data: {
          type: "mobile_booking_created",
          bookingId: decision.booking.id,
          classSessionId: decision.classSession.id,
          clientId,
        },
      })
    } catch (pushError) {
      console.error("Mobile payment booking push failed:", pushError)
    }

    return NextResponse.json({
      success: true,
      bookingId: decision.booking.id,
      status: decision.booking.status,
      chargedCardOnFile: false,
      paymentId: payment.id,
    })
  } catch (error) {
    console.error("Mobile schedule payment confirmation error:", error)
    return NextResponse.json({ error: "Failed to confirm payment" }, { status: 500 })
  }
}

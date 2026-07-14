import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { lockClassSession } from "@/lib/db-locks"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  normalizeStripeProcessor,
  type StripeProcessor,
} from "@/lib/stripe-payment-processor"
import { decrementClientCredit, grantClientCredits } from "@/lib/location-scoped-credits"
import { upsertClientPackAutoRenewPlan, upsertClientRecurringBookingPlan } from "@/lib/client-booking-plans"
import { findBookingCashAllocationMinor } from "@/lib/booking-cash-allocation"
import {
  PAYMENT_REFUND_SOURCE_BOOKING_CONFIRMATION_ROLLBACK,
  executeReservedPaymentRefund,
  reservePaymentRefundAttempt,
} from "@/lib/payment-refund-service"
import {
  confirmRyftCheckoutPayment,
  readRyftCheckoutContext,
  RyftPaymentNotCompleteError,
  RyftPaymentOperationError,
} from "@/lib/ryft-payment-service"
import { rollbackCapturedRyftCheckout } from "@/lib/ryft-checkout-rollback"

function formatStartTime(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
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

type MobileBookingPaymentContext = {
  classSessionId: string
  classTypeId: string
  locationId: string
  clientId: string
  studioId: string
  creditsPurchased: number
  bookingType: "single" | "pack" | "recurring"
  autoRenewRequested: boolean
  offerLabel: string
  recurringInterval: string | null
  recurringIntervalCount: number
  creditsPerInterval: number
  packExpiresAfterDays: number | null
  currentIntervalStart: Date
  currentIntervalEnd: Date | null
  nextChargeAt: Date | null
}

function contextText(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function contextPositiveInteger(value: unknown, fallback: number) {
  const parsed = typeof value === "number" ? value : Number.parseInt(String(value || ""), 10)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

function contextBoolean(value: unknown) {
  return value === true || value === "true"
}

function contextDate(value: unknown) {
  const text = contextText(value)
  if (!text) return null
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

function parseMobileBookingPaymentContext(
  value: Record<string, unknown>
): MobileBookingPaymentContext {
  const bookingTypeRaw = contextText(value.bookingType) || "single"
  if (!["single", "pack", "recurring"].includes(bookingTypeRaw)) {
    throw new Error("Payment booking type is invalid")
  }
  const bookingType = bookingTypeRaw as MobileBookingPaymentContext["bookingType"]
  const classSessionId = contextText(value.classSessionId)
  const classTypeId = contextText(value.classTypeId)
  const locationId = contextText(value.locationId)
  const clientId = contextText(value.clientId)
  const studioId = contextText(value.studioId)
  if (!classSessionId || !classTypeId || !locationId) {
    throw new Error("Payment class, class type, or location is missing")
  }
  const creditsPurchased = contextPositiveInteger(value.creditsPurchased, 1)
  const recurringIntervalCount = contextPositiveInteger(
    value.recurringIntervalCount,
    1
  )
  const creditsPerInterval = contextPositiveInteger(
    value.creditsPerInterval,
    creditsPurchased
  )
  const packExpiresAfterDays = contextPositiveInteger(
    value.packExpiresAfterDays,
    0
  ) || null
  const currentIntervalStart = contextDate(value.currentIntervalStart) || new Date()
  let currentIntervalEnd = contextDate(value.currentIntervalEnd)
  const recurringInterval = contextText(value.recurringInterval) || null
  if (!currentIntervalEnd && bookingType === "recurring") {
    currentIntervalEnd = new Date(currentIntervalStart)
    if (recurringInterval === "month") {
      currentIntervalEnd.setMonth(
        currentIntervalEnd.getMonth() + recurringIntervalCount
      )
    } else {
      currentIntervalEnd.setDate(
        currentIntervalEnd.getDate() + recurringIntervalCount * 7
      )
    }
  }
  return {
    classSessionId,
    classTypeId,
    locationId,
    clientId,
    studioId,
    creditsPurchased,
    bookingType,
    autoRenewRequested: contextBoolean(value.autoRenew),
    offerLabel:
      contextText(value.offerLabel) ||
      (bookingType === "recurring" ? "Membership" : "Class pack"),
    recurringInterval,
    recurringIntervalCount,
    creditsPerInterval,
    packExpiresAfterDays,
    currentIntervalStart,
    currentIntervalEnd,
    nextChargeAt: contextDate(value.nextChargeAt),
  }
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
    const requestedProvider = String(body?.provider || "").trim().toUpperCase()
    const paymentId = String(body?.paymentId || "").trim()

    if (!paymentId) {
      return NextResponse.json({ error: "paymentId is required" }, { status: 400 })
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

    if (
      requestedProvider &&
      requestedProvider !== "RYFT" &&
      requestedProvider !== "STRIPE"
    ) {
      return NextResponse.json(
        { error: "Unsupported payment provider" },
        { status: 400 }
      )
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
        provider: true,
        providerAccountScopeId: true,
        providerPaymentSessionId: true,
        providerTransactionId: true,
        providerCustomerId: true,
        providerPaymentMethodId: true,
        amount: true,
        currency: true,
        status: true,
        stripePaymentIntentId: true,
        stripeConnectedAccountId: true,
        stripeProcessor: true,
        checkoutContext: true,
        bookingCashAllocations: true,
      },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }
    const provider = payment.provider
    if (requestedProvider && requestedProvider !== provider) {
      return NextResponse.json(
        { error: "Payment provider does not match this payment" },
        { status: 409 }
      )
    }

    let accountScopeId: string
    let stripeProcessor: StripeProcessor = normalizeStripeProcessor(null)
    let providerPaymentId: string
    let providerTransactionId: string | null = null
    let providerPaymentMethodId: string | null = null
    let providerCustomerId: string | null = null
    let receiptUrl: string | null = null
    let receivedAmountMinor: number
    let checkoutRecord: Record<string, unknown>

    if (provider === "RYFT") {
      const paymentSessionId = String(
        body?.paymentSessionId || body?.providerPaymentId || ""
      ).trim()
      if (!paymentSessionId) {
        return NextResponse.json(
          { error: "paymentSessionId is required" },
          { status: 400 }
        )
      }
      if (
        payment.provider !== "RYFT" ||
        payment.providerPaymentSessionId !== paymentSessionId ||
        !payment.providerAccountScopeId
      ) {
        return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
      }
      const localContext = readRyftCheckoutContext(payment.checkoutContext)
      const locationId = contextText(localContext.locationId)
      if (
        !locationId ||
        contextText(localContext.studioId) !== studio.id ||
        contextText(localContext.clientId) !== clientId
      ) {
        return NextResponse.json(
          { error: "Ryft payment context is invalid" },
          { status: 400 }
        )
      }
      // An in-flight payment is owned by the provider account selected when its
      // Payment Session was created. Re-resolving today's location route here
      // would strand a captured payment after an owner changes account routing.
      // confirmRyftCheckoutPayment retrieves the exact session through this
      // pinned account and verifies its amount, currency, studio, client and
      // local Payment metadata before any booking is fulfilled.
      const pinnedAccountScopeId = payment.providerAccountScopeId
      const pinnedCurrency = normalizeCurrencyCode(payment.currency)
      try {
        const confirmed = await confirmRyftCheckoutPayment({
          studioId: studio.id,
          clientId,
          paymentId: payment.id,
          paymentSessionId,
          expectedContextKind: "mobile_booking",
        })
        if (
          confirmed.payment.providerAccountScopeId !== pinnedAccountScopeId ||
          normalizeCurrencyCode(confirmed.payment.currency) !== pinnedCurrency ||
          contextText(confirmed.context.locationId) !== locationId
        ) {
          return NextResponse.json(
            { error: "Confirmed Ryft payment does not match its pinned checkout" },
            { status: 409 }
          )
        }
        accountScopeId = pinnedAccountScopeId
        providerPaymentId = confirmed.session.id
        providerTransactionId = confirmed.transactionId
        providerPaymentMethodId = confirmed.paymentMethodId
        providerCustomerId = confirmed.customerId
        receivedAmountMinor = confirmed.session.amount
        checkoutRecord = confirmed.context
      } catch (error) {
        if (error instanceof RyftPaymentNotCompleteError) {
          return NextResponse.json(
            {
              error: error.message,
              status: error.status,
              paymentId: payment.id,
              pending: true,
              doNotRetry: true,
            },
            { status: 409 }
          )
        }
        if (error instanceof RyftPaymentOperationError) {
          if (error.code === "RYFT_STORED_CREDENTIAL_MISSING") {
            const refund = await rollbackCapturedRyftCheckout({
              paymentId: payment.id,
              reason: "STORED_CREDENTIAL_MISSING",
            })
            return NextResponse.json(
              {
                error:
                  "Ryft did not store the reusable card required for this plan. The captured payment has been rolled back.",
                paymentId: payment.id,
                refundStatus: refund.refundStatus,
                doNotRetry: true,
              },
              { status: 409 },
            )
          }
          return NextResponse.json(
            {
              error: error.message,
              code: error.code,
              paymentId: payment.id,
              doNotRetry: error.ambiguous,
            },
            { status: error.ambiguous ? 503 : 409 }
          )
        }
        throw error
      }
    } else {
      const paymentIntentId = String(
        body?.paymentIntentId || body?.providerPaymentId || ""
      ).trim()
      if (!paymentIntentId) {
        return NextResponse.json(
          { error: "paymentIntentId is required" },
          { status: 400 }
        )
      }
      if (payment.provider === "RYFT") {
        return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
      }
      if (payment.stripePaymentIntentId !== paymentIntentId) {
        const intentPayment = await db.payment.findFirst({
          where: {
            stripePaymentIntentId: paymentIntentId,
            studioId: studio.id,
            clientId,
            provider: "STRIPE",
          },
          select: {
            id: true,
            provider: true,
            providerAccountScopeId: true,
            providerPaymentSessionId: true,
            providerTransactionId: true,
            providerCustomerId: true,
            providerPaymentMethodId: true,
            amount: true,
            currency: true,
            status: true,
            stripePaymentIntentId: true,
            stripeConnectedAccountId: true,
            stripeProcessor: true,
            checkoutContext: true,
            bookingCashAllocations: true,
          },
        })
        if (!intentPayment) {
          return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
        }
        payment = intentPayment
      }

      const stripeAccountScopeId =
        payment.stripeConnectedAccountId || studio.stripeAccountId
      if (!stripeAccountScopeId) {
        return NextResponse.json(
          { error: "Payment account not found" },
          { status: 400 }
        )
      }
      accountScopeId = stripeAccountScopeId
      stripeProcessor = normalizeStripeProcessor(payment.stripeProcessor)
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
      const latestCharge =
        typeof paymentIntent.latest_charge === "object" &&
        paymentIntent.latest_charge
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
      providerPaymentId = paymentIntent.id
      providerTransactionId = latestChargeId
      providerPaymentMethodId =
        typeof paymentIntent.payment_method === "string"
          ? paymentIntent.payment_method
          : paymentIntent.payment_method?.id || null
      providerCustomerId =
        typeof paymentIntent.customer === "string"
          ? paymentIntent.customer
          : paymentIntent.customer?.id || null
      receiptUrl = latestCharge?.receipt_url || null
      receivedAmountMinor = paymentIntent.amount_received
      checkoutRecord = paymentIntent.metadata
      if (
        paymentIntent.id !== paymentIntentId ||
        paymentIntent.amount !== payment.amount ||
        !Number.isSafeInteger(receivedAmountMinor) ||
        receivedAmountMinor <= 0 ||
        receivedAmountMinor !== payment.amount ||
        normalizeCurrencyCode(paymentIntent.currency) !==
          normalizeCurrencyCode(payment.currency)
      ) {
        return NextResponse.json(
          {
            error:
              "The confirmed Stripe amount or currency does not match the payment record. No booking or automatic refund was attempted.",
          },
          { status: 409 }
        )
      }
    }

    if (
      !Number.isSafeInteger(receivedAmountMinor) ||
      receivedAmountMinor !== Math.trunc(payment.amount)
    ) {
      return NextResponse.json(
        {
          error:
            "The captured amount does not match the local payment. No booking or automatic refund was attempted.",
        },
        { status: 409 }
      )
    }
    const checkout = parseMobileBookingPaymentContext(checkoutRecord)
    if (
      checkout.clientId !== clientId ||
      checkout.studioId !== studio.id
    ) {
      return NextResponse.json(
        { error: "Payment booking metadata is invalid" },
        { status: 400 }
      )
    }
    const {
      classSessionId: intentClassSessionId,
      classTypeId: checkoutClassTypeId,
      locationId: checkoutLocationId,
      creditsPurchased,
      bookingType,
      autoRenewRequested,
      offerLabel,
      recurringInterval,
      recurringIntervalCount: normalizedRecurringIntervalCount,
      creditsPerInterval,
      packExpiresAfterDays,
      currentIntervalStart,
      currentIntervalEnd,
      nextChargeAt,
    } = checkout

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

      if (
        (checkoutClassTypeId && classSession.classType.id !== checkoutClassTypeId) ||
        (checkoutLocationId && classSession.location.id !== checkoutLocationId)
      ) {
        return reserveRollback("PAYMENT_CONTEXT_MISMATCH")
      }

      if (classSession.startTime < new Date()) {
        return reserveRollback("STARTED")
      }

      const activeBookingCount = await tx.booking.count({
        where: {
          classSessionId: classSession.id,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
        },
      })

      const existingBooking = await tx.booking.findFirst({
        where: {
          clientId,
          classSessionId: classSession.id,
        },
        select: { id: true, status: true, paymentId: true },
        orderBy: { createdAt: "desc" },
      })

      if (existingBooking && existingBooking.status !== "CANCELLED" && existingBooking.status !== "NO_SHOW") {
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

      if (existingBooking?.paymentId === payment.id || paymentBookings.length > 0) {
        return { kind: "PAYMENT_ALREADY_CONSUMED" as const }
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
          provider,
          providerAccountScopeId: accountScopeId,
          providerPaymentSessionId: providerPaymentId,
          providerTransactionId,
          providerCustomerId,
          providerPaymentMethodId,
          ...(provider === "STRIPE"
            ? {
                stripePaymentIntentId: providerPaymentId,
                stripeChargeId: providerTransactionId,
                stripeConnectedAccountId: accountScopeId,
                stripeProcessor,
              }
            : {}),
          receiptUrl,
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
      if (bookingType === "pack" || bookingType === "recurring") {
        const packExpiresAt =
          bookingType === "pack" && packExpiresAfterDays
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
            source: provider.toLowerCase(),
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
              ? `The automatic refund is pending with ${provider === "RYFT" ? "Ryft" : "Stripe"}.`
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

    try {
      const paymentAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
      if (
        bookingType === "pack" &&
        autoRenewRequested &&
        providerPaymentMethodId &&
        providerCustomerId
      ) {
        const plan = await upsertClientPackAutoRenewPlan({
          studioId: studio.id,
          clientId,
          classTypeName: decision.classSession.classType.name,
          teacherName: `${decision.classSession.teacher.user.firstName} ${decision.classSession.teacher.user.lastName}`,
          locationName: decision.classSession.location.name,
          locationId: decision.classSession.location.id,
          creditsPerRenewal: creditsPurchased,
          pricePerCycle: paymentAmount,
          currency: payment.currency,
          stripePaymentMethodId:
            provider === "STRIPE" ? providerPaymentMethodId : null,
          stripeConnectedAccountId:
            provider === "STRIPE" ? accountScopeId : null,
          stripeProcessor,
          stripeCustomerId: provider === "STRIPE" ? providerCustomerId : null,
          paymentProvider: provider,
          providerAccountScopeId: accountScopeId,
          providerCustomerId,
          providerPaymentMethodId,
          initialProviderPaymentId: providerPaymentId,
          expiresAfterDays: packExpiresAfterDays || undefined,
        })
        if (decision.creditGrantId) {
          await db.clientCreditGrant.update({
            where: { id: decision.creditGrantId },
            data: { clientBookingPlanId: plan.id },
          })
        }
      }

      if (
        bookingType === "recurring" &&
        providerPaymentMethodId &&
        providerCustomerId
      ) {
        const intervalCount = normalizedRecurringIntervalCount
        const intervalUnit = recurringInterval === "month" ? "month" : "week"
        const intervalEnd = currentIntervalEnd || nextChargeAt || currentIntervalStart
        const plan = await upsertClientRecurringBookingPlan({
          studioId: studio.id,
          clientId,
          classTypeName: decision.classSession.classType.name,
          teacherName: `${decision.classSession.teacher.user.firstName} ${decision.classSession.teacher.user.lastName}`,
          locationName: decision.classSession.location.name,
          locationId: decision.classSession.location.id,
          pricePerCycle: paymentAmount,
          currency: payment.currency,
          stripePaymentMethodId:
            provider === "STRIPE" ? providerPaymentMethodId : null,
          stripeCustomerId: provider === "STRIPE" ? providerCustomerId : null,
          stripeConnectedAccountId:
            provider === "STRIPE" ? accountScopeId : null,
          stripeProcessor,
          paymentProvider: provider,
          providerAccountScopeId: accountScopeId,
          providerCustomerId,
          providerPaymentMethodId,
          initialProviderPaymentId: providerPaymentId,
          billingInterval: intervalUnit,
          billingIntervalCount: intervalCount,
          creditsPerInterval,
          currentIntervalStart,
          currentIntervalEnd: intervalEnd,
          nextChargeAt: nextChargeAt || intervalEnd,
          title: offerLabel,
          description: `${creditsPerInterval} class credit${creditsPerInterval === 1 ? "" : "s"} every ${intervalCount} ${intervalUnit}${intervalCount > 1 ? "s" : ""}.`,
        })
        if (decision.creditGrantId) {
          await db.clientCreditGrant.update({
            where: { id: decision.creditGrantId },
            data: { clientBookingPlanId: plan.id },
          })
        }
      }
    } catch (planError) {
      console.error("Failed to sync mobile booking plan:", planError)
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

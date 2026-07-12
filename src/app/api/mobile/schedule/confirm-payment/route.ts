import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { scheduleAutomationJobsForBookingCreated } from "@/lib/automation-jobs"
import { lockClassSession } from "@/lib/db-locks"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  normalizeStripeProcessor,
} from "@/lib/stripe-payment-processor"
import { decrementClientCredit, grantClientCredits } from "@/lib/location-scoped-credits"
import { upsertClientPackAutoRenewPlan, upsertClientRecurringBookingPlan } from "@/lib/client-booking-plans"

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
        stripePaymentIntentId: true,
        stripeConnectedAccountId: true,
        stripeProcessor: true,
      },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }

    if (payment.stripePaymentIntentId && payment.stripePaymentIntentId !== paymentIntentId) {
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
          stripePaymentIntentId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
        },
      })

      if (!intentPayment) {
        return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
      }

      payment = intentPayment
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
    if (!intentClassSessionId || intentClientId !== clientId) {
      return NextResponse.json({ error: "Payment booking metadata is invalid" }, { status: 400 })
    }

    const decision = await db.$transaction(async (tx) => {
      await lockClassSession(tx, intentClassSessionId)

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
        return { kind: "NOT_FOUND" as const }
      }

      if (classSession.startTime < new Date()) {
        return { kind: "STARTED" as const }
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
          return { kind: "BOOKED" as const, booking: existingBooking, classSession }
        }
        return { kind: "DUPLICATE" as const }
      }

      if (activeBookingCount >= classSession.capacity) {
        return { kind: "FULL" as const }
      }

      const paidAmount = toMajorCurrencyAmount(payment.amount, payment.currency) / creditsPurchased
      const booking = existingBooking
        ? await tx.booking.update({
            where: { id: existingBooking.id },
            data: {
              status: "CONFIRMED",
              cancelledAt: null,
              cancellationReason: null,
              paidAmount,
              paymentId: payment.id,
            },
            select: { id: true, status: true, paymentId: true },
          })
        : await tx.booking.create({
            data: {
              studioId: studio.id,
              clientId,
              classSessionId: classSession.id,
              status: "CONFIRMED",
              paidAmount,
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

      return { kind: "BOOKED" as const, booking, classSession, creditGrantId }
    })

    if (decision.kind !== "BOOKED") {
      try {
        const refund = await runtime.stripe.refunds.create(
          { payment_intent: paymentIntentId },
          getStripeRequestOptions(runtime, {
            idempotencyKey: `mobile-booking-confirm-refund:${payment.id}:${decision.kind}`,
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
      } catch (refundError) {
        console.error("Mobile booking payment refund failed:", refundError)
      }

      if (decision.kind === "FULL") {
        return NextResponse.json({ error: "Class is full" }, { status: 409 })
      }
      if (decision.kind === "DUPLICATE") {
        return NextResponse.json({ error: "You are already booked in this class" }, { status: 409 })
      }
      if (decision.kind === "STARTED") {
        return NextResponse.json({ error: "Cannot book a class in the past" }, { status: 400 })
      }
      return NextResponse.json({ error: "Class session not found" }, { status: 404 })
    }

    const latestCharge =
      typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
        ? paymentIntent.latest_charge
        : null

    await db.payment.update({
      where: { id: payment.id },
      data: {
        status: "SUCCEEDED",
        stripePaymentIntentId: paymentIntent.id,
        stripeChargeId: latestCharge?.id || null,
        stripeConnectedAccountId: accountScopeId,
        stripeProcessor,
        receiptUrl: latestCharge?.receipt_url || null,
        failureMessage: null,
      },
    })

    try {
      const paymentAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
      if (bookingType === "pack" && autoRenewRequested && stripePaymentMethodId) {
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
          stripePaymentMethodId,
          stripeConnectedAccountId: accountScopeId,
          stripeProcessor,
          stripeCustomerId,
          expiresAfterDays: packExpiresAfterDays || undefined,
        })
        if (decision.creditGrantId) {
          await db.clientCreditGrant.update({
            where: { id: decision.creditGrantId },
            data: { clientBookingPlanId: plan.id },
          })
        }
      }

      if (bookingType === "recurring" && stripePaymentMethodId && stripeCustomerId) {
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

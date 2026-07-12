import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { setCustomerDefaultCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"
import { grantClientCredits } from "@/lib/location-scoped-credits"
import { upsertClientPackAutoRenewPlan, upsertClientRecurringBookingPlan } from "@/lib/client-booking-plans"

function parsePositiveInt(value: unknown, fallback: number) {
  const parsed = Number.parseInt(String(value || ""), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parseDate(value: unknown, fallback: Date | null = null) {
  if (typeof value !== "string" || !value) return fallback
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed
}

function addDays(start: Date, days: number | null) {
  if (!days || !Number.isFinite(days) || days <= 0) return null
  const next = new Date(start)
  next.setDate(next.getDate() + days)
  return next
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const paymentIntentId = typeof body?.paymentIntentId === "string" ? body.paymentIntentId : null
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId : null

    if (!paymentIntentId || !paymentId) {
      return NextResponse.json({ error: "paymentIntentId and paymentId are required" }, { status: 400 })
    }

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

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in again to complete this purchase" }, { status: 401 })
    }

    const payment = await db.payment.findFirst({
      where: {
        id: paymentId,
        studioId: studio.id,
        clientId: decoded.clientId,
      },
      include: {
        creditLedger: {
          select: { id: true, delta: true },
        },
      },
    })
    if (!payment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }
    if (payment.stripePaymentIntentId && payment.stripePaymentIntentId !== paymentIntentId) {
      return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
    }

    const accountScopeId = payment.stripeConnectedAccountId || studio.stripeAccountId
    if (!accountScopeId) {
      return NextResponse.json({ error: "Payment account not found" }, { status: 400 })
    }

    const runtime = getStripeRuntime(payment.stripeProcessor, accountScopeId)
    const stripe = runtime.stripe
    const paymentIntent = await stripe.paymentIntents.retrieve(
      paymentIntentId,
      getStripeRequestOptions(runtime)
    )

    if (paymentIntent.status !== "succeeded") {
      return NextResponse.json({
        error: "Payment not completed",
        status: paymentIntent.status,
      }, { status: 400 })
    }

    if (paymentIntent.metadata?.purchaseKind !== "credits_only") {
      return NextResponse.json({ error: "This payment is not a credit purchase" }, { status: 400 })
    }

    if (payment.status === "SUCCEEDED" && payment.creditLedger.length > 0) {
      return NextResponse.json({
        success: true,
        creditsPurchased: payment.creditLedger.reduce((sum, row) => sum + Math.max(0, row.delta), 0),
        locationName: paymentIntent.metadata.locationName || "Location",
        offerLabel: paymentIntent.metadata.offerLabel || "Credits",
      })
    }

    const metadata = paymentIntent.metadata || {}
    const clientId = metadata.clientId || decoded.clientId
    const locationId = metadata.locationId || null
    const locationName = metadata.locationName || "Location"
    const classTypeName = metadata.classTypeName || "Class"
    const bookingType = metadata.bookingType || "single"
    const offerLabel = metadata.offerLabel || "Credits"
    const creditsPurchased = parsePositiveInt(metadata.creditsPurchased, 1)
    const paymentAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
    const stripePaymentMethodId =
      typeof paymentIntent.payment_method === "string"
        ? paymentIntent.payment_method
        : paymentIntent.payment_method?.id || null
    const stripeCustomerId =
      typeof paymentIntent.customer === "string"
        ? paymentIntent.customer
        : paymentIntent.customer?.id || null

    if (clientId !== decoded.clientId) {
      return NextResponse.json({ error: "Payment does not belong to this client" }, { status: 400 })
    }

    if (stripePaymentMethodId && stripeCustomerId) {
      try {
        await setCustomerDefaultCardOnFileForRuntime({
          runtime,
          customerId: stripeCustomerId,
          paymentMethodId: stripePaymentMethodId,
        })
      } catch (error) {
        console.error("[CREDIT PURCHASE] Failed to set default card on file:", error)
      }
    }

    const result = await db.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "SUCCEEDED",
          stripeChargeId: paymentIntent.latest_charge as string,
          stripePaymentIntentId: paymentIntentId,
          stripeConnectedAccountId: runtime.accountScopeId,
          stripeProcessor: runtime.processor,
        },
      })

      const grantKind = bookingType === "recurring" ? ClientCreditGrantKind.MEMBERSHIP : ClientCreditGrantKind.PACK
      const startsAt = parseDate(metadata.currentIntervalStart, new Date()) || new Date()
      const currentIntervalEnd = parseDate(metadata.currentIntervalEnd)
      const nextChargeAt = parseDate(metadata.nextChargeAt)
      const expiresAfterDays = parsePositiveInt(metadata.packExpiresAfterDays, 0) || null
      const expiresAt =
        bookingType === "recurring"
          ? currentIntervalEnd
          : addDays(new Date(), expiresAfterDays)

      const grantResult = await grantClientCredits(tx, {
        studio,
        studioId: studio.id,
        clientId,
        locationId,
        amount: creditsPurchased,
        ledger: {
          reason: bookingType === "recurring" ? "membership_initial_grant" : "credit_purchase",
          source: "stripe",
          paymentId: payment.id,
          metadata: {
            purchaseKind: "credits_only",
            bookingType,
            offerLabel,
          },
        },
        grant: {
          kind: grantKind,
          title: offerLabel,
          startsAt,
          expiresAt,
          amountPaid: paymentAmount,
          currency: payment.currency,
          metadata: {
            purchaseKind: "credits_only",
            bookingType,
            offerId: metadata.offerId || null,
            locationName,
            classTypeName,
          },
        },
      })

      return { grantId: grantResult.grantId, balanceAfter: grantResult.balanceAfter }
    })

    if (bookingType === "pack" && metadata.autoRenew === "true" && stripePaymentMethodId) {
      const expiresAfterDays = parsePositiveInt(metadata.packExpiresAfterDays, 0) || null
      await upsertClientPackAutoRenewPlan({
        studioId: studio.id,
        clientId,
        classTypeName,
        teacherName: "Any teacher",
        locationName,
        creditsPerRenewal: creditsPurchased,
        pricePerCycle: paymentAmount,
        currency: payment.currency,
        stripePaymentMethodId,
        stripeConnectedAccountId: runtime.accountScopeId,
        stripeProcessor: runtime.processor,
        stripeCustomerId,
        locationId,
        expiresAfterDays,
      })
    }

    if (bookingType === "recurring") {
      const billingInterval = metadata.recurringInterval === "month" ? "month" : "week"
      const billingIntervalCount = parsePositiveInt(metadata.recurringIntervalCount, 1)
      const currentIntervalStart = parseDate(metadata.currentIntervalStart, new Date()) || new Date()
      const currentIntervalEnd = parseDate(metadata.currentIntervalEnd, currentIntervalStart) || currentIntervalStart
      const nextChargeAt = parseDate(metadata.nextChargeAt, currentIntervalEnd)
      const plan = await upsertClientRecurringBookingPlan({
        studioId: studio.id,
        clientId,
        classTypeName,
        teacherName: "Any teacher",
        locationName,
        pricePerCycle: paymentAmount,
        currency: payment.currency,
        stripePaymentMethodId: stripePaymentMethodId || undefined,
        stripeConnectedAccountId: runtime.accountScopeId,
        stripeProcessor: runtime.processor,
        stripeCustomerId,
        nextChargeAt,
        locationId,
        title: offerLabel,
        description: `${creditsPurchased} class credit${creditsPurchased === 1 ? "" : "s"} per billing period.`,
        billingInterval,
        billingIntervalCount,
        creditsPerInterval: creditsPurchased,
        currentIntervalStart,
        currentIntervalEnd,
      })

      if (result.grantId) {
        await db.clientCreditGrant.update({
          where: { id: result.grantId },
          data: { clientBookingPlanId: plan.id },
        })
        await db.clientCreditLedger.updateMany({
          where: { paymentId: payment.id },
          data: { clientBookingPlanId: plan.id },
        })
      }
    }

    return NextResponse.json({
      success: true,
      creditsPurchased,
      locationName,
      offerLabel,
      balanceAfter: result.balanceAfter,
    })
  } catch (error) {
    console.error("Error confirming credit purchase:", error)
    return NextResponse.json({ error: "Failed to confirm credit purchase" }, { status: 500 })
  }
}

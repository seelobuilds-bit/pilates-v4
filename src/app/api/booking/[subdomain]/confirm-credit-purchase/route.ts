import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { setCustomerDefaultCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"
import { grantClientCredits } from "@/lib/location-scoped-credits"
import {
  resyncClientBookingPlanAutomationsForClient,
  upsertClientPackAutoRenewPlan,
  upsertClientRecurringBookingPlan,
} from "@/lib/client-booking-plans"
import { reconcileFullyRefundedPaymentCreditEntitlements } from "@/lib/payment-refund-service"
import { deliverGiftPurchase, settlePaidGiftPurchase } from "@/lib/gift-credit-purchases"
import { redeemPromotionForPayment } from "@/lib/promotions"

function parsePositiveInt(value: unknown, fallback: number) {
  const parsed = Number.parseInt(String(value || ""), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parsePositiveNumber(value: unknown, fallback: number) {
  const parsed = Number(value)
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

    if (paymentIntent.metadata?.purchaseKind === "gift_credits") {
      const settled = await settlePaidGiftPurchase({
        paymentId: payment.id,
        paymentIntentId,
        stripeChargeId:
          typeof paymentIntent.latest_charge === "string"
            ? paymentIntent.latest_charge
            : paymentIntent.latest_charge?.id || null,
        accountScopeId,
        processor: runtime.processor,
        metadata: paymentIntent.metadata,
      })
      const delivery = await deliverGiftPurchase(settled.giftPurchaseId).catch((error) => {
        console.error("[GIFT] Delivery failed after successful payment:", error)
        return { delivered: false, skipped: false }
      })
      const gift = await db.giftPurchase.findUnique({
        where: { id: settled.giftPurchaseId },
        select: { offerLabel: true, credits: true, recipientEmail: true, deliveryStatus: true },
      })
      return NextResponse.json({
        success: true,
        kind: "giftPurchase",
        offerLabel: gift?.offerLabel || "Gift credits",
        creditsPurchased: gift?.credits || 1,
        recipientEmail: gift?.recipientEmail || null,
        delivered: gift?.deliveryStatus === "SENT" || delivery.delivered,
      })
    }

    if (paymentIntent.metadata?.purchaseKind !== "credits_only") {
      return NextResponse.json({ error: "This payment is not a credit purchase" }, { status: 400 })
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
    const renewalPrice = parsePositiveNumber(metadata.renewalPriceMajor, paymentAmount)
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
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
      )

      const lockedPayment = await tx.payment.findFirst({
        where: {
          id: payment.id,
          studioId: studio.id,
          clientId,
        },
        select: {
          id: true,
          status: true,
          stripePaymentIntentId: true,
          refunds: {
            where: {
              status: { notIn: ["FAILED", "CANCELED"] },
            },
            orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
            take: 1,
            select: { id: true, status: true },
          },
        },
      })

      if (!lockedPayment) {
        return { kind: "PAYMENT_MISSING" as const }
      }
      if (
        lockedPayment.stripePaymentIntentId &&
        lockedPayment.stripePaymentIntentId !== paymentIntentId
      ) {
        return { kind: "PAYMENT_MISMATCH" as const }
      }
      if (
        lockedPayment.status === "REFUNDED" ||
        lockedPayment.status === "PARTIALLY_REFUNDED"
      ) {
        return {
          kind: "PAYMENT_REFUNDED" as const,
          paymentStatus: lockedPayment.status,
        }
      }
      if (lockedPayment.refunds.length > 0) {
        return {
          kind: "PAYMENT_REFUND_CONFLICT" as const,
          refundStatus: lockedPayment.refunds[0].status,
        }
      }

      // Refund reconciliation and credit spending both lock payment-backed
      // grants before touching a linked plan. Preserve the same global order
      // here: Payment -> Grant -> Client -> Plan. Re-read after locking so a
      // replay never makes a plan decision from stale grant state.
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ClientCreditGrant" WHERE "studioId" = ${studio.id} AND "paymentId" = ${lockedPayment.id} ORDER BY id FOR UPDATE`
      )
      const [paymentCreditGrants, paymentCreditLedger] = await Promise.all([
        tx.clientCreditGrant.findMany({
          where: {
            studioId: studio.id,
            clientId,
            paymentId: lockedPayment.id,
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            kind: true,
            status: true,
            clientBookingPlanId: true,
          },
        }),
        tx.clientCreditLedger.findMany({
          where: {
            studioId: studio.id,
            clientId,
            paymentId: lockedPayment.id,
            delta: { gt: 0 },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            delta: true,
            balanceAfter: true,
            clientCreditGrantId: true,
          },
        }),
      ])

      const grantIdsFromLedger = new Set(
        paymentCreditLedger
          .map((row) => row.clientCreditGrantId)
          .filter((grantId): grantId is string => Boolean(grantId))
      )
      const existingGrant =
        paymentCreditGrants.find(
          (grant) =>
            grantIdsFromLedger.has(grant.id) && Boolean(grant.clientBookingPlanId)
        ) ||
        paymentCreditGrants.find((grant) => grantIdsFromLedger.has(grant.id)) ||
        paymentCreditGrants.find((grant) => Boolean(grant.clientBookingPlanId)) ||
        paymentCreditGrants[0] ||
        null
      const latestCreditLedger =
        paymentCreditLedger[paymentCreditLedger.length - 1] || null

      await tx.payment.update({
        where: { id: lockedPayment.id },
        data: {
          status: "SUCCEEDED",
          stripeChargeId:
            typeof paymentIntent.latest_charge === "string"
              ? paymentIntent.latest_charge
              : paymentIntent.latest_charge?.id || null,
          stripePaymentIntentId: paymentIntentId,
          stripeConnectedAccountId: runtime.accountScopeId,
          stripeProcessor: runtime.processor,
        },
      })

      const alreadyGranted = Boolean(existingGrant || paymentCreditLedger.length > 0)
      let grantId = existingGrant?.id || latestCreditLedger?.clientCreditGrantId || null
      let balanceAfter = latestCreditLedger?.balanceAfter ?? null
      const linkedPlanId = existingGrant?.clientBookingPlanId || null
      let grantCanRecoverPlan = Boolean(
        existingGrant &&
          grantIdsFromLedger.has(existingGrant.id) &&
          (existingGrant.status === "ACTIVE" || existingGrant.status === "USED")
      )

      if (!alreadyGranted) {
        const grantKind = bookingType === "recurring" ? ClientCreditGrantKind.MEMBERSHIP : ClientCreditGrantKind.PACK
        const startsAt = parseDate(metadata.currentIntervalStart, new Date()) || new Date()
        const currentIntervalEnd = parseDate(metadata.currentIntervalEnd)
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
            paymentId: lockedPayment.id,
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
        grantId = grantResult.grantId
        balanceAfter = grantResult.balanceAfter
        grantCanRecoverPlan = Boolean(grantResult.grantId)
      }

      let planId = linkedPlanId
      let planSynced = false
      const expectedGrantKind =
        bookingType === "recurring"
          ? ClientCreditGrantKind.MEMBERSHIP
          : ClientCreditGrantKind.PACK
      const shouldRecoverPlan = Boolean(
        grantId &&
          !linkedPlanId &&
          grantCanRecoverPlan &&
          (!existingGrant || existingGrant.kind === expectedGrantKind)
      )

      if (
        shouldRecoverPlan &&
        bookingType === "pack" &&
        metadata.autoRenew === "true" &&
        stripePaymentMethodId
      ) {
        const expiresAfterDays = parsePositiveInt(metadata.packExpiresAfterDays, 0) || null
        const plan = await upsertClientPackAutoRenewPlan({
          studioId: studio.id,
          clientId,
          classTypeName,
          teacherName: "Any teacher",
          locationName,
          creditsPerRenewal: creditsPurchased,
          pricePerCycle: renewalPrice,
          currency: payment.currency,
          stripePaymentMethodId,
          stripeConnectedAccountId: runtime.accountScopeId,
          stripeProcessor: runtime.processor,
          stripeCustomerId,
          locationId,
          expiresAfterDays,
        }, { tx })
        planId = plan.id
        planSynced = true
      } else if (shouldRecoverPlan && bookingType === "recurring") {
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
          pricePerCycle: renewalPrice,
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
        }, { tx })
        planId = plan.id
        planSynced = true
      }

      if (planSynced && planId && grantId) {
        const grantLink = await tx.clientCreditGrant.updateMany({
          where: {
            id: grantId,
            paymentId: lockedPayment.id,
            studioId: studio.id,
            clientId,
            status: { in: ["ACTIVE", "USED"] },
            clientBookingPlanId: null,
          },
          data: { clientBookingPlanId: planId },
        })
        if (grantLink.count !== 1) {
          throw new Error("Credit grant changed before its booking plan could be linked")
        }

        const ledgerLink = await tx.clientCreditLedger.updateMany({
          where: {
            paymentId: lockedPayment.id,
            studioId: studio.id,
            clientId,
            clientCreditGrantId: grantId,
            delta: { gt: 0 },
          },
          data: { clientBookingPlanId: planId },
        })
        if (ledgerLink.count < 1) {
          throw new Error("Credit ledger changed before its booking plan could be linked")
        }
      }


      await redeemPromotionForPayment(tx, lockedPayment.id)

      return {
        kind: alreadyGranted ? "ALREADY_GRANTED" as const : "GRANTED" as const,
        grantId,
        balanceAfter,
        planId,
        planSynced,
      }
    }, { maxWait: 10_000, timeout: 30_000 })

    if (result.kind === "PAYMENT_MISSING") {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }
    if (result.kind === "PAYMENT_MISMATCH") {
      return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
    }
    if (result.kind === "PAYMENT_REFUNDED") {
      return NextResponse.json({
        error: "This payment has already been refunded and cannot grant credits",
        reason: "PAYMENT_REFUNDED",
        status: result.paymentStatus,
      }, { status: 409 })
    }
    if (result.kind === "PAYMENT_REFUND_CONFLICT") {
      return NextResponse.json({
        error: "This payment has a refund in progress or already completed and cannot grant credits",
        reason: "PAYMENT_REFUND_CONFLICT",
        status: result.refundStatus,
      }, { status: 409 })
    }

    if (result.planSynced) {
      await reconcileFullyRefundedPaymentCreditEntitlements(payment.id)
      await resyncClientBookingPlanAutomationsForClient(studio.id, clientId)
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

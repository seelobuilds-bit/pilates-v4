import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientToken } from "@/lib/client-auth"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { setCustomerDefaultCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
} from "@/lib/stripe-payment-processor"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import {
  buildVaultPaymentReference,
  revokeVaultAccessForFullyRefundedPayment,
} from "@/lib/vault-subscription-safety"

function stripeObjectId(value: { id: string } | string | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

function isExactStripeProcessor(
  value: string
): value is typeof STRIPE_PROCESSOR_PRIMARY | typeof STRIPE_PROCESSOR_BACKUP {
  return value === STRIPE_PROCESSOR_PRIMARY || value === STRIPE_PROCESSOR_BACKUP
}

function isExactMinorAmount(value: number) {
  return Number.isSafeInteger(value) && value > 0
}

// POST - Confirm a one-time Vault payment and create its payment-linked access.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true, subdomain: true },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientToken(subdomain)
    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }
    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const body = await request.json()
    const paymentIntentId =
      typeof body?.paymentIntentId === "string" ? body.paymentIntentId.trim() : ""
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId.trim() : ""
    if (!paymentIntentId || !paymentId) {
      return NextResponse.json(
        { error: "paymentIntentId and paymentId are required" },
        { status: 400 }
      )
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
    const accountScopeId = payment.stripeConnectedAccountId
    if (
      payment.stripePaymentIntentId !== paymentIntentId ||
      !accountScopeId ||
      !isExactStripeProcessor(payment.stripeProcessor) ||
      !isExactMinorAmount(payment.amount)
    ) {
      return NextResponse.json(
        { error: "Payment provider identity is incomplete or does not match" },
        { status: 409 }
      )
    }

    const runtime = getStripeRuntime(payment.stripeProcessor, accountScopeId)
    if (
      runtime.processor !== payment.stripeProcessor ||
      runtime.accountScopeId !== accountScopeId
    ) {
      return NextResponse.json(
        { error: "Payment provider scope does not match" },
        { status: 409 }
      )
    }

    const paymentIntent = await runtime.stripe.paymentIntents.retrieve(
      paymentIntentId,
      getStripeRequestOptions(runtime)
    )
    const latestChargeId = stripeObjectId(paymentIntent.latest_charge)
    const interval = paymentIntent.metadata?.interval
    const planId = paymentIntent.metadata?.planId
    const expectedProcessorMetadata =
      runtime.processor === STRIPE_PROCESSOR_BACKUP ? "backup" : "primary"

    if (
      paymentIntent.id !== paymentIntentId ||
      paymentIntent.status !== "succeeded" ||
      paymentIntent.amount !== payment.amount ||
      paymentIntent.amount_received !== payment.amount ||
      normalizeCurrencyCode(paymentIntent.currency) !==
        normalizeCurrencyCode(payment.currency) ||
      !latestChargeId ||
      paymentIntent.metadata?.type !== "vault_subscription" ||
      paymentIntent.metadata?.studioId !== studio.id ||
      paymentIntent.metadata?.clientId !== decoded.clientId ||
      !planId ||
      (interval !== "monthly" && interval !== "yearly") ||
      paymentIntent.metadata?.currentStripeProcessor !== expectedProcessorMetadata
    ) {
      return NextResponse.json(
        { error: "Stripe payment details do not match this Vault purchase" },
        { status: 409 }
      )
    }

    const paymentReference = buildVaultPaymentReference(payment.id)
    const paidAmount = toMajorCurrencyAmount(payment.amount, payment.currency)
    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
      )
      const lockedPayment = await tx.payment.findFirst({
        where: {
          id: payment.id,
          studioId: studio.id,
          clientId: decoded.clientId,
        },
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          createdAt: true,
          stripePaymentIntentId: true,
          stripeChargeId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          refunds: {
            where: { status: { notIn: ["FAILED", "CANCELED"] } },
            orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
            take: 1,
            select: { id: true, status: true },
          },
        },
      })

      if (!lockedPayment) return { kind: "PAYMENT_MISSING" as const }
      if (
        lockedPayment.stripePaymentIntentId !== paymentIntentId ||
        lockedPayment.stripeConnectedAccountId !== payment.stripeConnectedAccountId ||
        lockedPayment.stripeProcessor !== payment.stripeProcessor ||
        lockedPayment.amount !== paymentIntent.amount ||
        normalizeCurrencyCode(lockedPayment.currency) !==
          normalizeCurrencyCode(paymentIntent.currency) ||
        (lockedPayment.stripeChargeId && lockedPayment.stripeChargeId !== latestChargeId)
      ) {
        return { kind: "PAYMENT_MISMATCH" as const }
      }

      if (
        lockedPayment.status === "REFUNDED" ||
        lockedPayment.status === "PARTIALLY_REFUNDED"
      ) {
        if (lockedPayment.status === "REFUNDED") {
          await revokeVaultAccessForFullyRefundedPayment(tx, lockedPayment.id)
        }
        return { kind: "PAYMENT_REFUNDED" as const }
      }
      if (lockedPayment.refunds.length > 0) {
        return { kind: "PAYMENT_REFUND_CONFLICT" as const }
      }
      if (
        lockedPayment.status !== "PENDING" &&
        lockedPayment.status !== "PROCESSING" &&
        lockedPayment.status !== "SUCCEEDED"
      ) {
        return { kind: "PAYMENT_STATE_CONFLICT" as const }
      }

      // The Payment lock serializes against refund reservation. This advisory
      // lock additionally prevents two confirmation requests from creating two
      // access rows before either row exists to lock.
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${paymentReference}))`
      )

      const plan = await tx.vaultSubscriptionPlan.findFirst({
        where: { id: planId, studioId: studio.id },
        include: { communityChat: true },
      })
      if (!plan) return { kind: "PLAN_MISSING" as const }

      const referencedSubscriptions = await tx.vaultSubscriber.findMany({
        where: { stripeSubscriptionId: paymentReference },
        include: {
          chatMembership: true,
          plan: {
            select: { id: true, name: true, audience: true },
          },
        },
        take: 2,
      })
      if (referencedSubscriptions.length > 1) {
        return { kind: "ENTITLEMENT_REFERENCE_CONFLICT" as const }
      }

      let subscription = referencedSubscriptions[0] || null
      if (
        subscription &&
        (subscription.clientId !== decoded.clientId ||
          subscription.planId !== plan.id ||
          subscription.stripeConnectedAccountId !== runtime.accountScopeId ||
          subscription.stripeProcessor !== runtime.processor)
      ) {
        return { kind: "ENTITLEMENT_REFERENCE_CONFLICT" as const }
      }
      if (subscription?.status === "refunded") {
        return { kind: "ENTITLEMENT_REVOKED" as const }
      }

      // A confirmation completed immediately before this deployment may have
      // created the old unlinked row. Adopt it only when every available local
      // payment attribute matches and exactly one candidate exists.
      if (!subscription) {
        const legacyCandidates = await tx.vaultSubscriber.findMany({
          where: {
            clientId: decoded.clientId,
            planId: plan.id,
            stripeSubscriptionId: null,
            stripeConnectedAccountId: runtime.accountScopeId,
            stripeProcessor: runtime.processor,
            paidAmount,
            createdAt: { gte: lockedPayment.createdAt },
          },
          include: {
            chatMembership: true,
            plan: {
              select: { id: true, name: true, audience: true },
            },
          },
          orderBy: { createdAt: "asc" },
          take: 2,
        })
        if (legacyCandidates.length === 1) {
          subscription = await tx.vaultSubscriber.update({
            where: { id: legacyCandidates[0].id },
            data: { stripeSubscriptionId: paymentReference },
            include: {
              chatMembership: true,
              plan: {
                select: { id: true, name: true, audience: true },
              },
            },
          })
        }
      }

      const now = new Date()
      if (!subscription) {
        const periodEnd = new Date(now)
        if (interval === "monthly") periodEnd.setMonth(periodEnd.getMonth() + 1)
        else periodEnd.setFullYear(periodEnd.getFullYear() + 1)

        subscription = await tx.vaultSubscriber.create({
          data: {
            clientId: decoded.clientId,
            planId: plan.id,
            interval,
            status: "active",
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            paidAmount,
            stripeSubscriptionId: paymentReference,
            stripeConnectedAccountId: runtime.accountScopeId,
            stripeProcessor: runtime.processor,
          },
          include: {
            chatMembership: true,
            plan: {
              select: { id: true, name: true, audience: true },
            },
          },
        })
      }

      if (
        subscription.status === "active" &&
        plan.communityChat?.isEnabled &&
        !subscription.chatMembership
      ) {
        await tx.vaultSubscriptionChatMember.create({
          data: {
            chatId: plan.communityChat.id,
            subscriberId: subscription.id,
            role: "member",
          },
        })
      }

      await tx.payment.update({
        where: { id: lockedPayment.id },
        data: {
          status: "SUCCEEDED",
          stripeChargeId: latestChargeId,
          stripePaymentIntentId: paymentIntentId,
          stripeConnectedAccountId: runtime.accountScopeId,
          stripeProcessor: runtime.processor,
          failureMessage: null,
        },
      })

      return { kind: "CONFIRMED" as const, subscription }
    }, { maxWait: 10_000, timeout: 30_000 })

    if (result.kind === "PAYMENT_MISSING") {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }
    if (result.kind === "PLAN_MISSING") {
      return NextResponse.json({ error: "Plan not found" }, { status: 404 })
    }
    if (
      result.kind === "PAYMENT_REFUNDED" ||
      result.kind === "PAYMENT_REFUND_CONFLICT" ||
      result.kind === "ENTITLEMENT_REVOKED"
    ) {
      return NextResponse.json(
        { error: "This payment is being refunded or has already been refunded" },
        { status: 409 }
      )
    }
    if (result.kind !== "CONFIRMED") {
      return NextResponse.json(
        { error: "Payment or Vault access state changed during confirmation" },
        { status: 409 }
      )
    }

    const stripePaymentMethodId = stripeObjectId(paymentIntent.payment_method)
    const stripeCustomerId = stripeObjectId(paymentIntent.customer)
    if (stripePaymentMethodId && stripeCustomerId) {
      try {
        await setCustomerDefaultCardOnFileForRuntime({
          runtime,
          customerId: stripeCustomerId,
          paymentMethodId: stripePaymentMethodId,
        })
      } catch (error) {
        console.error("[SUBSCRIPTION] Failed to set default card on file:", error)
      }
    }

    void resyncMembershipExpiringAutomationJobsForClient(
      studio.id,
      decoded.clientId
    ).catch((automationError) => {
      console.error("Failed to resync membership-expiring automations:", automationError)
    })

    return NextResponse.json({
      success: true,
      subscription: {
        id: result.subscription.id,
        planName: result.subscription.plan.name,
        interval: result.subscription.interval,
        currentPeriodEnd: result.subscription.currentPeriodEnd,
      },
    })
  } catch (error) {
    console.error("Error confirming subscription:", error)
    return NextResponse.json({ error: "Failed to confirm subscription" }, { status: 500 })
  }
}

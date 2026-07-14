import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientToken } from "@/lib/client-auth"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { setCustomerDefaultCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import { PAYMENT_PROVIDER_RYFT } from "@/lib/payments/provider"
import {
  RyftPaymentNotCompleteError,
  RyftPaymentOperationError,
} from "@/lib/ryft-payment-service"
import { confirmAndFulfilCapturedRyftCheckout } from "@/lib/ryft-captured-fulfillment"

function contextString(context: Record<string, unknown>, key: string) {
  const value = context[key]
  return typeof value === "string" ? value : ""
}

// POST - Confirm subscription payment and create subscription
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params

    // Get studio
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        subdomain: true,
        paymentProvider: true,
        stripeAccountId: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    // Authenticate client
    const decoded = await verifyClientToken(subdomain)
    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const body = await request.json()
    const paymentIntentId =
      typeof body?.providerPaymentId === "string"
        ? body.providerPaymentId
        : typeof body?.paymentReference === "string"
          ? body.paymentReference
          : typeof body?.paymentSessionId === "string"
            ? body.paymentSessionId
            : typeof body?.paymentIntentId === "string"
              ? body.paymentIntentId
              : null
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId : null

    if (!paymentIntentId || !paymentId) {
      return NextResponse.json({ error: "payment reference and paymentId are required" }, { status: 400 })
    }

    // Get payment record
    const payment = await db.payment.findUnique({
      where: { id: paymentId },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }

    if (payment.studioId !== studio.id) {
      return NextResponse.json({ error: "Payment does not belong to this studio" }, { status: 400 })
    }

    if (payment.clientId !== decoded.clientId) {
      return NextResponse.json({ error: "Payment does not belong to this client" }, { status: 400 })
    }

    const paymentProvider = payment.provider
    if (paymentProvider === PAYMENT_PROVIDER_RYFT) {
      const fulfilment = await confirmAndFulfilCapturedRyftCheckout({
        paymentId: payment.id,
        paymentSessionId: paymentIntentId,
      })
      if (fulfilment.kind !== "vault_subscription") {
        return NextResponse.json({ error: "Payment context mismatch" }, { status: 409 })
      }
      if (fulfilment.outcome === "ROLLED_BACK") {
        return NextResponse.json(
          {
            error: "The subscription could not be safely activated and the captured payment has been rolled back.",
            refundStatus: fulfilment.refund.refundStatus,
          },
          { status: 409 }
        )
      }
      const subscription = fulfilment.result.subscription
      return NextResponse.json({
        success: true,
        subscription: {
          id: subscription.id,
          planName: subscription.plan.name,
          interval: subscription.interval,
          currentPeriodEnd: subscription.currentPeriodEnd,
        },
      })
    }

    let providerPaymentMethodId: string | null = null
    let providerCustomerId: string | null = null
    let providerAccountScopeId: string | null = null
    let stripePaymentMethodId: string | null = null
    let stripeCustomerId: string | null = null
    let stripeChargeId: string | null = null
    let runtime: ReturnType<typeof getStripeRuntime> | null = null

    if (payment.stripePaymentIntentId && payment.stripePaymentIntentId !== paymentIntentId) {
      return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
    }
    const accountScopeId = payment.stripeConnectedAccountId || studio.stripeAccountId
    if (!accountScopeId) {
      return NextResponse.json({ error: "Studio payment setup incomplete" }, { status: 400 })
    }
    runtime = getStripeRuntime(payment.stripeProcessor, accountScopeId)
    const paymentIntent = await runtime.stripe.paymentIntents.retrieve(
      paymentIntentId,
      getStripeRequestOptions(runtime)
    )
    if (paymentIntent.status !== "succeeded") {
      return NextResponse.json({
        error: "Payment not completed",
        status: paymentIntent.status
      }, { status: 400 })
    }
    const context: Record<string, unknown> = paymentIntent.metadata
    stripePaymentMethodId =
      typeof paymentIntent.payment_method === "string"
        ? paymentIntent.payment_method
        : paymentIntent.payment_method?.id || null
    stripeCustomerId =
      typeof paymentIntent.customer === "string"
        ? paymentIntent.customer
        : paymentIntent.customer?.id || null
    providerPaymentMethodId = stripePaymentMethodId
    providerCustomerId = stripeCustomerId
    providerAccountScopeId = runtime.accountScopeId
    stripeChargeId =
      typeof paymentIntent.latest_charge === "string"
        ? paymentIntent.latest_charge
        : paymentIntent.latest_charge?.id || null
    if (runtime && stripePaymentMethodId && stripeCustomerId) {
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

    // Update payment status
    await db.payment.update({
      where: { id: paymentId },
      data: {
        status: "SUCCEEDED",
        stripeChargeId,
        stripePaymentIntentId: paymentIntentId,
        stripeConnectedAccountId: runtime.accountScopeId,
        stripeProcessor: runtime.processor,
      },
    })

    // Get subscription details from metadata
    const planId = contextString(context, "planId")
    const clientId = contextString(context, "clientId")
    const metadataStudioId = contextString(context, "studioId")
    const interval = contextString(context, "interval") as "monthly" | "yearly"

    if (!planId || !clientId) {
      return NextResponse.json({ error: "Missing subscription information" }, { status: 400 })
    }

    if (interval !== "monthly" && interval !== "yearly") {
      return NextResponse.json({ error: "Invalid billing interval metadata" }, { status: 400 })
    }

    if (clientId !== decoded.clientId) {
      return NextResponse.json({ error: "Payment metadata client mismatch" }, { status: 400 })
    }

    if (metadataStudioId && metadataStudioId !== studio.id) {
      return NextResponse.json({ error: "Payment metadata studio mismatch" }, { status: 400 })
    }

    // Check for existing subscription (idempotency)
    const now = new Date()
    const existingSubscription = await db.vaultSubscriber.findFirst({
      where: {
        clientId,
        planId,
        OR: [
          { status: "active" },
          { status: "cancelled", currentPeriodEnd: { gt: now } },
        ],
      },
    })

    if (existingSubscription) {
      // Already subscribed, return the existing subscription
      return NextResponse.json({
        success: true,
        subscription: existingSubscription,
      })
    }

    // Get the plan
    const plan = await db.vaultSubscriptionPlan.findFirst({
      where: { id: planId, studioId: studio.id },
      include: { communityChat: true }
    })

    if (!plan) {
      return NextResponse.json({ error: "Plan not found" }, { status: 404 })
    }

    // Calculate period dates
    const periodEnd = new Date(now)
    if (interval === "monthly") {
      periodEnd.setMonth(periodEnd.getMonth() + 1)
    } else {
      periodEnd.setFullYear(periodEnd.getFullYear() + 1)
    }

    // Create subscription
    const subscription = await db.vaultSubscriber.create({
      data: {
        clientId,
        planId,
        interval,
        status: "active",
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        paidAmount: toMajorCurrencyAmount(payment.amount, payment.currency),
        stripeConnectedAccountId: runtime?.accountScopeId || null,
        stripeProcessor: runtime?.processor,
        paymentProvider,
        providerAccountScopeId,
        providerCustomerId,
        providerPaymentMethodId,
        initialProviderPaymentId: paymentIntentId,
      },
      include: {
        plan: {
          select: {
            id: true,
            name: true,
            audience: true,
          }
        }
      }
    })

    // Add to community chat if enabled
    if (plan.communityChat?.isEnabled) {
      await db.vaultSubscriptionChatMember.create({
        data: {
          chatId: plan.communityChat.id,
          subscriberId: subscription.id,
          role: "member"
        }
      })
    }

    void resyncMembershipExpiringAutomationJobsForClient(studio.id, clientId).catch((automationError) => {
      console.error("Failed to resync membership-expiring automations:", automationError)
    })

    return NextResponse.json({
      success: true,
      subscription: {
        id: subscription.id,
        planName: subscription.plan.name,
        interval: subscription.interval,
        currentPeriodEnd: subscription.currentPeriodEnd,
      },
    })
  } catch (error) {
    console.error("Error confirming subscription:", error)
    if (error instanceof RyftPaymentNotCompleteError) {
      return NextResponse.json(
        { error: error.message, status: error.status },
        { status: error.status === "PendingAction" ? 402 : 409 }
      )
    }
    if (error instanceof RyftPaymentOperationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.code === "RYFT_PAYMENT_NOT_FOUND" ? 404 : 409 }
      )
    }
    return NextResponse.json({ error: "Failed to confirm subscription" }, { status: 500 })
  }
}

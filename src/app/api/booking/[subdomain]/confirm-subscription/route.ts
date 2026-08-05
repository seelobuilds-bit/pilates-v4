import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientToken } from "@/lib/client-auth"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { setCustomerDefaultCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
} from "@/lib/stripe-payment-processor"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import { finalizeVerifiedVaultPaymentSuccess } from "@/lib/vault-payment-finalization"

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
    if (
      payment.providerAccountId ||
      payment.providerTransactionId ||
      payment.providerSessionId
    ) {
      return NextResponse.json(
        {
          error:
            "Provider-neutral Vault payments must be confirmed through their canonical checkout.",
          code: "PROVIDER_CHECKOUT_CONFIRMATION_REQUIRED",
        },
        { status: 409 }
      )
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

    const result = await finalizeVerifiedVaultPaymentSuccess({
      paymentId: payment.id,
      paymentIntentId,
      chargeId: latestChargeId,
      amountMinor: paymentIntent.amount,
      amountReceivedMinor: paymentIntent.amount_received,
      currency: paymentIntent.currency,
      studioId: studio.id,
      clientId: decoded.clientId,
      planId,
      interval,
      accountScopeId: runtime.accountScopeId,
      processor: runtime.processor,
      receiptUrl:
        typeof paymentIntent.latest_charge === "object" && paymentIntent.latest_charge
          ? paymentIntent.latest_charge.receipt_url
          : null,
    })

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

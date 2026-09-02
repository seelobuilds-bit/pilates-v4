import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveCreditPurchaseClientIdentity } from "@/lib/credit-purchase-client-auth"
import {
  getStripeRequestOptions,
  getStripeRuntime,
} from "@/lib/stripe-payment-processor"
import {
  readExactLegacyUnplannedCreditPurchaseReplay,
  settleSucceededCreditPurchase,
} from "@/lib/credit-purchase-settlement"
import {
  deliverGiftPurchase,
  settlePaidGiftPurchase,
} from "@/lib/gift-credit-purchases"
import {
  finalizeGenericCreditCheckout,
  ProviderCreditFinalizationError,
} from "@/lib/payments/provider-credit-purchase"
import { parseProviderCheckoutRequestMetadata } from "@/lib/payments/provider-checkout-service"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const checkoutId =
      typeof body?.checkoutId === "string" ? body.checkoutId.trim() : null
    const paymentIntentId =
      typeof body?.paymentIntentId === "string" ? body.paymentIntentId : null
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId : null

    if (!checkoutId && (!paymentIntentId || !paymentId)) {
      return NextResponse.json(
        { error: "checkoutId or paymentIntentId and paymentId are required" },
        { status: 400 }
      )
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await resolveCreditPurchaseClientIdentity(request, {
      studioId: studio.id,
      studioSubdomain: subdomain,
    })
    if (!decoded) {
      return NextResponse.json(
        { error: "Please sign in again to complete this purchase" },
        { status: 401 }
      )
    }

    if (checkoutId) {
      const operation = await db.paymentOperation.findFirst({
        where: {
          id: checkoutId,
          studioId: studio.id,
          payment: {
            studioId: studio.id,
            clientId: decoded.clientId,
          },
        },
        select: {
          id: true,
          requestMetadata: true,
          payment: { select: { id: true } },
        },
      })
      const metadata = parseProviderCheckoutRequestMetadata(
        operation?.requestMetadata
      )
      if (
        !operation?.payment ||
        !metadata ||
        (metadata.purpose !== "CREDIT_PURCHASE" &&
          metadata.purpose !== "GIFT_CREDIT_PURCHASE")
      ) {
        return NextResponse.json(
          { error: "Credit checkout not found" },
          { status: 404 }
        )
      }
      const result = await finalizeGenericCreditCheckout(operation.id)
      return NextResponse.json({
        success: true,
        ...result,
      })
    }

    const payment = await db.payment.findFirst({
      where: { id: paymentId, studioId: studio.id, clientId: decoded.clientId },
    })
    if (!payment) {
      return NextResponse.json(
        { error: "Payment record not found" },
        { status: 404 }
      )
    }
    // A provider-neutral Stripe payment can also have a compatibility
    // stripePaymentIntentId. It must settle only through checkoutId so the
    // pinned operation, account, credential, plan hash and recurring authority
    // are all verified together.
    if (
      payment.provider ||
      payment.providerAccountId ||
      payment.providerTransactionId ||
      payment.providerSessionId
    ) {
      return NextResponse.json(
        {
          error: "Use provider checkout confirmation for this credit purchase.",
          code: "PROVIDER_CHECKOUT_CONFIRMATION_REQUIRED",
        },
        { status: 409 }
      )
    }
    if (payment.stripePaymentIntentId !== paymentIntentId) {
      return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
    }
    const accountScopeId = payment.stripeConnectedAccountId
    if (!accountScopeId) {
      return NextResponse.json(
        { error: "Payment account not found" },
        { status: 400 }
      )
    }

    const runtime = getStripeRuntime(payment.stripeProcessor, accountScopeId)
    const paymentIntent = await runtime.stripe.paymentIntents.retrieve(
      paymentIntentId,
      getStripeRequestOptions(runtime)
    )
    if (paymentIntent.status !== "succeeded") {
      return NextResponse.json(
        { error: "Payment not completed", status: paymentIntent.status },
        { status: 400 }
      )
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
      const delivery = await deliverGiftPurchase(settled.giftPurchaseId).catch(
        (error) => {
          console.error("[GIFT] Delivery failed after successful payment:", error)
          return { delivered: false, skipped: false }
        }
      )
      const gift = await db.giftPurchase.findUnique({
        where: { id: settled.giftPurchaseId },
        select: {
          offerLabel: true,
          credits: true,
          recipientEmail: true,
          deliveryStatus: true,
        },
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
      return NextResponse.json(
        { error: "This payment is not a credit purchase" },
        { status: 400 }
      )
    }

    if (
      payment.bookingSettlementPlan === null &&
      payment.bookingSettlementPlanHash === null
    ) {
      const replay = await readExactLegacyUnplannedCreditPurchaseReplay({
        paymentIntent,
        paymentId: payment.id,
        expectedStudioId: studio.id,
        expectedClientId: decoded.clientId,
        processor: runtime.processor,
        accountScopeId: runtime.accountScopeId,
      })
      if (!replay || replay.kind !== "ALREADY_GRANTED") {
        return NextResponse.json(
          {
            error: "This earlier credit purchase needs a manual safety review.",
            reason: "LEGACY_UNPLANNED_PAYMENT",
          },
          { status: 409 }
        )
      }
      return NextResponse.json({
        success: true,
        creditsPurchased: replay.creditsPurchased,
        locationName: replay.locationName,
        offerLabel: replay.offerLabel,
        balanceAfter: replay.balanceAfter,
      })
    }

    const result = await settleSucceededCreditPurchase({
      paymentIntent,
      paymentId: payment.id,
      expectedStudioId: studio.id,
      expectedClientId: decoded.clientId,
      processor: runtime.processor,
      accountScopeId: runtime.accountScopeId,
      followUpFailureMode: "log",
    })

    if (result.kind === "MANUAL_REVIEW") {
      return NextResponse.json(
        {
          error:
            "The payment succeeded, but its credits need a manual safety review.",
          reason: result.reason,
        },
        { status: 409 }
      )
    }
    if (result.kind === "MANUALLY_RESOLVED") {
      return NextResponse.json(
        {
          error: "This historical booking was already resolved safely.",
          reason: "MANUALLY_RESOLVED",
        },
        { status: 409 }
      )
    }

    return NextResponse.json({
      success: true,
      creditsPurchased: result.creditsPurchased,
      locationName: result.locationName,
      offerLabel: result.offerLabel,
      balanceAfter: result.balanceAfter,
    })
  } catch (error) {
    console.error("Error confirming credit purchase:", error)
    if (error instanceof ProviderCreditFinalizationError) {
      const status =
        error.code === "CHECKOUT_NOT_FOUND"
          ? 404
          : error.code === "CHECKOUT_NOT_SUCCEEDED"
            ? 409
            : 409
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status }
      )
    }
    return NextResponse.json(
      { error: "Failed to confirm credit purchase" },
      { status: 500 }
    )
  }
}

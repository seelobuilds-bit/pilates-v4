import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  getStripeRequestOptions,
  getStripeRuntime,
} from "@/lib/stripe-payment-processor"
import {
  readExactLegacyUnplannedCreditPurchaseReplay,
  settleSucceededCreditPurchase,
} from "@/lib/credit-purchase-settlement"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const paymentIntentId =
      typeof body?.paymentIntentId === "string" ? body.paymentIntentId : null
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId : null

    if (!paymentIntentId || !paymentId) {
      return NextResponse.json(
        { error: "paymentIntentId and paymentId are required" },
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

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json(
        { error: "Please sign in again to complete this purchase" },
        { status: 401 }
      )
    }

    const payment = await db.payment.findFirst({
      where: { id: paymentId, studioId: studio.id, clientId: decoded.clientId },
    })
    if (!payment) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }
    if (payment.stripePaymentIntentId !== paymentIntentId) {
      return NextResponse.json({ error: "Payment mismatch" }, { status: 400 })
    }
    const accountScopeId = payment.stripeConnectedAccountId
    if (!accountScopeId) {
      return NextResponse.json({ error: "Payment account not found" }, { status: 400 })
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
    if (paymentIntent.metadata?.purchaseKind !== "credits_only") {
      return NextResponse.json(
        { error: "This payment is not a credit purchase" },
        { status: 400 }
      )
    }

    const settlementProvider = {
      stripeProcessor: runtime.processor,
      accountScopeId: runtime.accountScopeId,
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
        processor: settlementProvider.stripeProcessor,
        accountScopeId: settlementProvider.accountScopeId,
      })
      if (!replay || replay.kind !== "ALREADY_GRANTED") {
        return NextResponse.json(
          {
            error:
              "This earlier credit purchase needs a manual safety review.",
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
      processor: settlementProvider.stripeProcessor,
      accountScopeId: settlementProvider.accountScopeId,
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
    return NextResponse.json(
      { error: "Failed to confirm credit purchase" },
      { status: 500 }
    )
  }
}

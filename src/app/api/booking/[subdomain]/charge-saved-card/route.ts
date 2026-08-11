import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { resolveCustomerCardOnFilePaymentMethodForRuntime } from "@/lib/stripe-card-on-file"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_PRIMARY,
  verifyStripeProcessorCanCharge,
} from "@/lib/stripe-payment-processor"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json().catch(() => null) as {
      paymentId?: unknown
    } | null
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId : null

    if (!paymentId) {
      return NextResponse.json({ error: "paymentId is required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        subdomain: true,
        stripeAccountId: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in again to use your saved card" }, { status: 401 })
    }

    const payment = await db.payment.findFirst({
      where: {
        id: paymentId,
        studioId: studio.id,
        clientId: decoded.clientId,
      },
      select: {
        id: true,
        status: true,
        stripePaymentIntentId: true,
        stripeConnectedAccountId: true,
        stripeProcessor: true,
        provider: true,
        providerAccountId: true,
        providerTransactionId: true,
        providerSessionId: true,
        amount: true,
        currency: true,
        client: {
          select: {
            id: true,
            stripeCustomerId: true,
            stripeCustomers: {
              where: {
                stripeConnectedAccountId: {
                  not: "",
                },
              },
              select: {
                stripeConnectedAccountId: true,
                stripeCustomerId: true,
                stripeProcessor: true,
              },
            },
          },
        },
      },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 })
    }

    // Provider-neutral Stripe payments keep Stripe compatibility identifiers,
    // but their saved authority is scoped through ProviderCustomer,
    // ProviderPaymentMethod and StoredPaymentMandate. Never reinterpret such a
    // row using the legacy global/connected-account card lookup.
    if (
      payment.provider ||
      payment.providerAccountId ||
      payment.providerTransactionId ||
      payment.providerSessionId
    ) {
      return NextResponse.json(
        {
          error: "Use the payment method attached to the provider checkout.",
          code: "PROVIDER_SAVED_METHOD_CHARGE_REQUIRED",
        },
        { status: 409 }
      )
    }

    if (!payment.stripePaymentIntentId) {
      return NextResponse.json({ error: "Payment is not ready yet" }, { status: 400 })
    }

    if (payment.status === "SUCCEEDED") {
      return NextResponse.json({
        success: true,
        paymentIntentId: payment.stripePaymentIntentId,
        status: "succeeded",
      })
    }

    if (payment.status !== "PENDING") {
      return NextResponse.json({ error: "Payment can no longer be charged" }, { status: 400 })
    }

    const accountScopeId = payment.stripeConnectedAccountId || studio.stripeAccountId
    if (!accountScopeId) {
      return NextResponse.json({ error: "Payment account not found" }, { status: 400 })
    }
    try {
      await verifyStripeProcessorCanCharge(
        payment.stripeProcessor,
        accountScopeId
      )
    } catch {
      return NextResponse.json(
        {
          error:
            "This historical payment account is read-only. Please use a studio-owned payment account.",
        },
        { status: 409 }
      )
    }
    const runtime = getStripeRuntime(payment.stripeProcessor, accountScopeId)

    const mappedCustomer = payment.client.stripeCustomers.find(
      (mapping) =>
        mapping.stripeConnectedAccountId === runtime.accountScopeId &&
        mapping.stripeProcessor === runtime.processor
    )
    const stripeCustomerId =
      mappedCustomer?.stripeCustomerId ||
      (runtime.processor === STRIPE_PROCESSOR_PRIMARY && accountScopeId === studio.stripeAccountId
        ? payment.client.stripeCustomerId
        : null)

    if (!stripeCustomerId) {
      return NextResponse.json({ error: "No saved card is available for this location" }, { status: 400 })
    }

    const stripe = runtime.stripe
    const paymentMethodId = await resolveCustomerCardOnFilePaymentMethodForRuntime({
      runtime,
      customerId: stripeCustomerId,
    })

    if (!paymentMethodId) {
      return NextResponse.json({ error: "No saved card is available for this location" }, { status: 400 })
    }

    const paymentIntent = await stripe.paymentIntents.confirm(
      payment.stripePaymentIntentId,
      {
        payment_method: paymentMethodId,
        return_url: `${request.nextUrl.origin}/${subdomain}/account`,
      },
      getStripeRequestOptions(runtime)
    )

    if (paymentIntent.status === "succeeded") {
      return NextResponse.json({
        success: true,
        paymentIntentId: paymentIntent.id,
        status: paymentIntent.status,
      })
    }

    if (paymentIntent.status === "requires_action" || paymentIntent.status === "requires_payment_method") {
      return NextResponse.json(
        {
          error: "This card needs verification. Please use the card form below.",
          status: paymentIntent.status,
        },
        { status: 402 }
      )
    }

    return NextResponse.json(
      {
        error: "Saved card payment could not be completed. Please use the card form below.",
        status: paymentIntent.status,
      },
      { status: 400 }
    )
  } catch (error) {
    console.error("Failed to charge saved card:", error)
    return NextResponse.json(
      { error: "Saved card payment could not be completed. Please use the card form below." },
      { status: 500 }
    )
  }
}

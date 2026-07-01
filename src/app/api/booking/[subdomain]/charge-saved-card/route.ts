import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { getStripe } from "@/lib/stripe"
import { resolveCustomerCardOnFilePaymentMethod } from "@/lib/stripe-card-on-file"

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
              },
            },
          },
        },
      },
    })

    if (!payment) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 })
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

    const connectedAccountId = payment.stripeConnectedAccountId || studio.stripeAccountId
    if (!connectedAccountId) {
      return NextResponse.json({ error: "Payment account not found" }, { status: 400 })
    }

    const mappedCustomer = payment.client.stripeCustomers.find(
      (mapping) => mapping.stripeConnectedAccountId === connectedAccountId
    )
    const stripeCustomerId =
      mappedCustomer?.stripeCustomerId ||
      (connectedAccountId === studio.stripeAccountId ? payment.client.stripeCustomerId : null)

    if (!stripeCustomerId) {
      return NextResponse.json({ error: "No saved card is available for this location" }, { status: 400 })
    }

    const stripe = getStripe()
    const paymentMethodId = await resolveCustomerCardOnFilePaymentMethod({
      stripe,
      stripeAccountId: connectedAccountId,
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
      {
        stripeAccount: connectedAccountId,
      }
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

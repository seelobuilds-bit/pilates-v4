import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getStripe } from "@/lib/stripe"
import { resolveCustomerCardOnFilePaymentMethod } from "@/lib/stripe-card-on-file"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId : null

    if (!paymentId) {
      return NextResponse.json({ error: "paymentId is required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true, stripeAccountId: true },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const payment = await db.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        stripePaymentIntentId: true,
        stripeConnectedAccountId: true,
        studioId: true,
      },
    })

    if (!payment || payment.studioId !== studio.id) {
      return NextResponse.json({ error: "Payment record not found" }, { status: 404 })
    }

    if (payment.status === "SUCCEEDED") {
      return NextResponse.json({ error: "Payment has already been completed" }, { status: 400 })
    }

    const connectedAccountId = payment.stripeConnectedAccountId || studio.stripeAccountId
    if (!connectedAccountId || !payment.stripePaymentIntentId) {
      return NextResponse.json({ error: "Payment is not ready for card-on-file checkout" }, { status: 400 })
    }

    const stripe = getStripe()
    const existingIntent = await stripe.paymentIntents.retrieve(
      payment.stripePaymentIntentId,
      {},
      { stripeAccount: connectedAccountId }
    )

    if (existingIntent.status === "succeeded") {
      const confirmRes = await fetch(new URL(`/api/booking/${subdomain}/confirm-payment`, request.nextUrl.origin), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentId: payment.id,
          paymentIntentId: existingIntent.id,
        }),
      })
      const data = await confirmRes.json().catch(() => ({}))
      return NextResponse.json(data, { status: confirmRes.status })
    }

    const customerId =
      typeof existingIntent.customer === "string"
        ? existingIntent.customer
        : existingIntent.customer?.id || null

    if (!customerId) {
      return NextResponse.json({ error: "No Stripe customer is linked to this checkout" }, { status: 400 })
    }

    const paymentMethodId = await resolveCustomerCardOnFilePaymentMethod({
      stripe,
      stripeAccountId: connectedAccountId,
      customerId,
    })

    if (!paymentMethodId) {
      return NextResponse.json({ error: "No saved card is available for this account" }, { status: 400 })
    }

    const chargedIntent = await stripe.paymentIntents.create(
      {
        amount: payment.amount,
        currency: payment.currency,
        customer: customerId,
        payment_method: paymentMethodId,
        confirm: true,
        off_session: true,
        metadata: {
          ...existingIntent.metadata,
          source: "web_card_on_file_booking",
          originalPaymentIntentId: existingIntent.id,
        },
      },
      {
        stripeAccount: connectedAccountId,
        idempotencyKey: `web-card-on-file:${payment.id}`,
      }
    )

    if (chargedIntent.status !== "succeeded") {
      await db.payment.update({
        where: { id: payment.id },
        data: {
          stripePaymentIntentId: chargedIntent.id,
          stripeConnectedAccountId: connectedAccountId,
          status: chargedIntent.status === "processing" ? "PROCESSING" : "FAILED",
          failureMessage: `Saved card payment was not completed (${chargedIntent.status}).`,
        },
      })
      return NextResponse.json(
        { error: "Saved card payment could not be completed", status: chargedIntent.status },
        { status: 402 }
      )
    }

    await db.payment.update({
      where: { id: payment.id },
      data: {
        stripePaymentIntentId: chargedIntent.id,
        stripeConnectedAccountId: connectedAccountId,
        failureMessage: null,
      },
    })

    const confirmRes = await fetch(new URL(`/api/booking/${subdomain}/confirm-payment`, request.nextUrl.origin), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        paymentId: payment.id,
        paymentIntentId: chargedIntent.id,
      }),
    })
    const data = await confirmRes.json().catch(() => ({}))
    return NextResponse.json(data, { status: confirmRes.status })
  } catch (error) {
    console.error("Error charging card on file:", error)
    return NextResponse.json({ error: "Failed to charge saved card" }, { status: 500 })
  }
}

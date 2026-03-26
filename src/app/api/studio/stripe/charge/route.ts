import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { ensureStripeCustomerForConnectedAccount } from "@/lib/stripe-customers"
import { getStripe, isStripeConfigured } from "@/lib/stripe"

function toMinorCurrency(amountInMajorUnits: number) {
  return Math.round(amountInMajorUnits * 100)
}

function toMajorCurrency(amountInMinorUnits: number) {
  return amountInMinorUnits / 100
}

export async function GET(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) {
    return auth.error
  }

  const search = String(request.nextUrl.searchParams.get("search") || "").trim()

  const clients = await db.client.findMany({
    where: {
      studioId: auth.studioId,
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: "insensitive" } },
              { lastName: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      stripeCustomerId: true,
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    take: 25,
  })

  return NextResponse.json({
    clients,
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) {
    return auth.error
  }

  try {
    const body = await request.json()
    const clientId = String(body?.clientId || "").trim()
    const mode = String(body?.mode || "CARD_ON_FILE").toUpperCase()
    const description = String(body?.description || "").trim() || null
    const amountMajor = Number(body?.amount || 0)

    if (!clientId) {
      return NextResponse.json({ error: "Client is required" }, { status: 400 })
    }
    if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
      return NextResponse.json({ error: "Amount must be greater than zero" }, { status: 400 })
    }
    if (mode !== "CARD_ON_FILE" && mode !== "TAP_TO_PAY") {
      return NextResponse.json({ error: "Unsupported collection mode" }, { status: 400 })
    }

    const [studio, client] = await Promise.all([
      db.studio.findUnique({
        where: { id: auth.studioId },
        select: {
          stripeAccountId: true,
        },
      }),
      db.client.findFirst({
        where: {
          id: clientId,
          studioId: auth.studioId,
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          studioId: true,
          stripeCustomerId: true,
        },
      }),
    ])

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const amount = toMinorCurrency(amountMajor)

    if (mode === "TAP_TO_PAY") {
      const payment = await db.payment.create({
        data: {
          studioId: auth.studioId,
          clientId: client.id,
          initiatedByUserId: auth.userId,
          amount,
          currency: "usd",
          status: "PENDING",
          description: description || "In-person tap to pay",
          origin: "TAP_TO_PAY",
          collectionMethod: "TAP_TO_PAY",
          cardPresent: true,
          mobileTapToPayReference: `tap_${Date.now().toString(36)}`,
        },
      })

      return NextResponse.json({
        ok: true,
        payment: {
          id: payment.id,
          amount: toMajorCurrency(payment.amount),
          status: payment.status,
          origin: payment.origin,
          collectionMethod: payment.collectionMethod,
          mobileTapToPayReference: payment.mobileTapToPayReference,
        },
      })
    }

    if (!studio?.stripeAccountId) {
      return NextResponse.json({ error: "Studio is not connected to Stripe" }, { status: 400 })
    }

    if (!isStripeConfigured()) {
      return NextResponse.json({ error: "Stripe is not configured" }, { status: 500 })
    }

    const payment = await db.payment.create({
      data: {
        studioId: auth.studioId,
        clientId: client.id,
        initiatedByUserId: auth.userId,
        amount,
        currency: "usd",
        status: "PROCESSING",
        description: description || "Charge client account",
        origin: "INSTRUCTOR_CHARGE",
        collectionMethod: "CARD_ON_FILE",
        cardPresent: false,
      },
    })

    try {
      const stripe = getStripe()
      const customerId = await ensureStripeCustomerForConnectedAccount({
        stripe,
        stripeAccountId: studio.stripeAccountId,
        client,
      })

      const intent = await stripe.paymentIntents.create(
        {
          amount,
          currency: "usd",
          customer: customerId,
          description: description || `Studio charge for ${client.firstName} ${client.lastName}`.trim(),
          confirm: true,
          off_session: true,
          automatic_payment_methods: {
            enabled: true,
          },
          metadata: {
            paymentId: payment.id,
            studioId: auth.studioId,
            clientId: client.id,
            source: "dashboard_manual_charge",
          },
          expand: ["latest_charge"],
        },
        {
          stripeAccount: studio.stripeAccountId,
        }
      )

      const latestCharge =
        typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null

      const updated = await db.payment.update({
        where: { id: payment.id },
        data: {
          status: intent.status === "succeeded" ? "SUCCEEDED" : "PROCESSING",
          stripePaymentIntentId: intent.id,
          stripeChargeId: latestCharge?.id || null,
          receiptUrl: latestCharge?.receipt_url || null,
          failureMessage: intent.last_payment_error?.message || null,
        },
      })

      return NextResponse.json({
        ok: true,
        payment: {
          id: updated.id,
          amount: toMajorCurrency(updated.amount),
          status: updated.status,
          origin: updated.origin,
          collectionMethod: updated.collectionMethod,
        },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to charge client account"
      await db.payment.update({
        where: { id: payment.id },
        data: {
          status: "FAILED",
          failureMessage: message,
        },
      })
      return NextResponse.json({ error: message }, { status: 400 })
    }
  } catch (error) {
    console.error("Failed to create studio charge:", error)
    return NextResponse.json({ error: "Failed to create charge" }, { status: 500 })
  }
}

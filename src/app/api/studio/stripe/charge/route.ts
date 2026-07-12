import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode, toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { requireCustomerCardOnFilePaymentMethodForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"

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
    const locationId = typeof body?.locationId === "string" && body.locationId.trim() ? body.locationId.trim() : null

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
          id: true,
          subdomain: true,
          stripeAccountId: true,
          stripeChargesEnabled: true,
          backupStripeEnabled: true,
          stripePayoutsEnabled: true,
          stripeOnboardingComplete: true,
          stripeCurrency: true,
          multiStripeAccountsAllowed: true,
          multiStripeAccountsEnabled: true,
          stripeAccounts: {
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
            select: {
              id: true,
              label: true,
              stripeAccountId: true,
              currency: true,
              locationId: true,
              isDefault: true,
              chargesEnabled: true,
              payoutsEnabled: true,
              onboardingComplete: true,
              disabledAt: true,
              status: true,
            },
          },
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

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const paymentRoute = resolveStripePaymentRoute(studio, {
      locationId,
      currency: studio.stripeCurrency,
    })
    const currency = normalizeCurrencyCode(paymentRoute.currency)
    const amount = toMinorCurrencyAmount(amountMajor, currency)

    if (mode === "TAP_TO_PAY") {
      const payment = await db.payment.create({
        data: {
          studioId: auth.studioId,
          clientId: client.id,
          initiatedByUserId: auth.userId,
          amount,
          currency,
          status: "PENDING",
          description: description || "In-person collection",
          origin: "TAP_TO_PAY",
          collectionMethod: "TAP_TO_PAY",
          cardPresent: false,
          stripeConnectedAccountId: paymentRoute.accountScopeId,
          stripeProcessor: paymentRoute.processor,
          mobileTapToPayReference: `tap_${Date.now().toString(36)}`,
        },
      })

      return NextResponse.json({
        ok: true,
        payment: {
          id: payment.id,
          amount: toMajorCurrencyAmount(payment.amount, payment.currency),
          status: payment.status,
          origin: payment.origin,
          collectionMethod: payment.collectionMethod,
          mobileTapToPayReference: payment.mobileTapToPayReference,
        },
      })
    }

    try {
      await verifyStripePaymentRouteCanCharge(paymentRoute)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Studio is not connected to Stripe" },
        { status: 400 }
      )
    }

    const payment = await db.payment.create({
      data: {
        studioId: auth.studioId,
        clientId: client.id,
        initiatedByUserId: auth.userId,
        amount,
        currency,
        status: "PROCESSING",
        description: description || "Charge client account",
        origin: "INSTRUCTOR_CHARGE",
        collectionMethod: "CARD_ON_FILE",
        cardPresent: false,
        stripeConnectedAccountId: paymentRoute.accountScopeId,
        stripeProcessor: paymentRoute.processor,
      },
    })

    try {
      const runtime = getStripeRuntimeForRoute(paymentRoute)
      const customerId = await ensureStripeCustomerForRuntime({
        runtime,
        legacyStudioStripeAccountId: studio.stripeAccountId,
        client,
      })
      const paymentMethodId = await requireCustomerCardOnFilePaymentMethodForRuntime({
        runtime,
        customerId,
      })

      const intent = await runtime.stripe.paymentIntents.create(
        {
          amount,
          currency,
          customer: customerId,
          payment_method: paymentMethodId,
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
            ...getStripeMetadata(paymentRoute.processor),
          },
          expand: ["latest_charge"],
        },
        getStripeRequestOptions(runtime, { idempotencyKey: `dashboard-manual-charge:${payment.id}` })
      )

      const latestCharge =
        typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null

      const updated = await db.payment.update({
        where: { id: payment.id },
        data: {
          status: intent.status === "succeeded" ? "SUCCEEDED" : "PROCESSING",
          stripePaymentIntentId: intent.id,
          stripeConnectedAccountId: paymentRoute.accountScopeId,
          stripeProcessor: paymentRoute.processor,
          stripeChargeId: latestCharge?.id || null,
          receiptUrl: latestCharge?.receipt_url || null,
          failureMessage: intent.last_payment_error?.message || null,
        },
      })

      return NextResponse.json({
        ok: true,
        payment: {
          id: updated.id,
          amount: toMajorCurrencyAmount(updated.amount, updated.currency),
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

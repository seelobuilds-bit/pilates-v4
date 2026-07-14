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
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { resolveRyftPaymentAccountRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftStoredPaymentOperationReservation,
  chargeRyftStoredPaymentMethod,
} from "@/lib/provider-off-session-payments"
import {
  buildProviderManualChargePaymentId,
  validateManualChargeRequestId,
} from "@/lib/payments/manual-charge"

class ManualChargeReplayMismatchError extends Error {}

async function chargeRyftClientAccount(input: {
  studioId: string
  initiatedByUserId: string
  client: { id: string; firstName: string; lastName: string }
  amountMajor: number
  description: string | null
  locationId: string | null
  requestId: string
}) {
  try {
    validateManualChargeRequestId(input.requestId)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid requestId" },
      { status: 400 }
    )
  }
  const route = await resolveRyftPaymentAccountRoute({
    studioId: input.studioId,
    locationId: input.locationId,
  })
  const currency = normalizeCurrencyCode(route.currency)
  const amount = toMinorCurrencyAmount(input.amountMajor, currency)
  if (amount < 30) {
    return NextResponse.json(
      { error: "Ryft charges must be at least 30 minor currency units" },
      { status: 400 }
    )
  }

  const paymentId = buildProviderManualChargePaymentId({
    studioId: input.studioId,
    clientId: input.client.id,
    requestId: input.requestId,
    purpose: "dashboard-charge",
  })
  const existingPayment = await db.payment.findUnique({ where: { id: paymentId } })
  if (
    existingPayment &&
    (existingPayment.studioId !== input.studioId ||
      existingPayment.clientId !== input.client.id ||
      existingPayment.provider !== "RYFT" ||
      existingPayment.providerAccountScopeId !== route.accountScopeId ||
      Math.trunc(existingPayment.amount) !== amount ||
      normalizeCurrencyCode(existingPayment.currency) !== currency)
  ) {
    return NextResponse.json(
      { error: "requestId was already used for different immutable charge details" },
      { status: 409 }
    )
  }
  if (existingPayment?.status === "SUCCEEDED") {
    return NextResponse.json({
      ok: true,
      replayed: true,
      payment: {
        id: existingPayment.id,
        provider: existingPayment.provider,
        amount: toMajorCurrencyAmount(existingPayment.amount, existingPayment.currency),
        status: existingPayment.status,
        origin: existingPayment.origin,
        collectionMethod: existingPayment.collectionMethod,
      },
    })
  }
  if (existingPayment?.status === "FAILED") {
    return NextResponse.json(
      {
        error: existingPayment.failureMessage || "The Ryft charge failed",
        paymentId: existingPayment.id,
        retryableWithNewRequest: true,
      },
      { status: 400 }
    )
  }
  const existingContext =
    existingPayment?.checkoutContext &&
    typeof existingPayment.checkoutContext === "object" &&
    !Array.isArray(existingPayment.checkoutContext)
      ? existingPayment.checkoutContext
      : null
  const existingInitialPaymentId =
    existingContext && typeof existingContext.initialProviderPaymentId === "string"
      ? existingContext.initialProviderPaymentId
      : null

  const authority = await db.paymentMethodReference.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.client.id,
      provider: "RYFT",
      accountScopeId: route.accountScopeId,
      ...(existingPayment?.providerPaymentMethodId
        ? { providerPaymentMethodId: existingPayment.providerPaymentMethodId }
        : {}),
      status: "ACTIVE",
      reusable: true,
      consents: {
        some: {
          usage: "UNSCHEDULED",
          status: "ACTIVE",
          revokedAt: null,
          ...(existingInitialPaymentId
            ? { initialProviderPaymentId: existingInitialPaymentId }
            : {}),
        },
      },
    },
    include: {
      consents: {
        where: {
          usage: "UNSCHEDULED",
          status: "ACTIVE",
          revokedAt: null,
          ...(existingInitialPaymentId
            ? { initialProviderPaymentId: existingInitialPaymentId }
            : {}),
        },
        orderBy: { consentVersion: "desc" },
        take: 1,
      },
    },
    orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
  })
  const consent = authority?.consents[0]
  if (!authority || !consent) {
    if (existingPayment) {
      return NextResponse.json(
        {
          error:
            "The existing Ryft charge is still pending reconciliation. Do not create another charge.",
          pending: true,
          paymentId: existingPayment.id,
          status: existingPayment.status,
        },
        { status: 409 }
      )
    }
    return NextResponse.json(
      {
        error:
          "This client has not authorized a reusable Ryft card for unscheduled studio charges",
      },
      { status: 400 }
    )
  }

  const description =
    input.description ||
    `Studio charge for ${input.client.firstName} ${input.client.lastName}`.trim()
  const checkoutContext = {
    kind: "dashboard_manual_charge",
    requestId: input.requestId,
    locationId: input.locationId,
    initialProviderPaymentId: consent.initialProviderPaymentId,
    storedCredentialUsage: "UNSCHEDULED",
    consentSource: "studio_dashboard_saved_card",
  }
  const chargeInput = {
    paymentId,
    operationKey: `dashboard-manual-charge:${input.requestId}`,
    studioId: input.studioId,
    clientId: input.client.id,
    accountScopeId: route.accountScopeId,
    providerCustomerId: authority.providerCustomerId,
    providerPaymentMethodId: authority.providerPaymentMethodId,
    initialProviderPaymentId: consent.initialProviderPaymentId,
    usage: "UNSCHEDULED" as const,
    amountMinor: amount,
    currency,
    description,
    checkoutContext,
  }
  const operationReservation = buildRyftStoredPaymentOperationReservation(chargeInput)
  let payment
  try {
    payment = await db.$transaction(async (tx) => {
      const reservedPayment = await tx.payment.upsert({
        where: { id: paymentId },
        create: {
          id: paymentId,
          studioId: input.studioId,
          clientId: input.client.id,
          initiatedByUserId: input.initiatedByUserId,
          amount,
          currency,
          status: "PENDING",
          provider: "RYFT",
          providerAccountScopeId: route.accountScopeId,
          providerCustomerId: authority.providerCustomerId,
          providerPaymentMethodId: authority.providerPaymentMethodId,
          description,
          checkoutContext,
          origin: "INSTRUCTOR_CHARGE",
          collectionMethod: "CARD_ON_FILE",
          cardPresent: false,
        },
        update: {},
      })
      if (
        reservedPayment.studioId !== input.studioId ||
        reservedPayment.clientId !== input.client.id ||
        reservedPayment.provider !== "RYFT" ||
        reservedPayment.providerAccountScopeId !== route.accountScopeId ||
        reservedPayment.providerCustomerId !== authority.providerCustomerId ||
        reservedPayment.providerPaymentMethodId !== authority.providerPaymentMethodId ||
        Math.trunc(reservedPayment.amount) !== amount ||
        normalizeCurrencyCode(reservedPayment.currency) !== currency
      ) {
        throw new ManualChargeReplayMismatchError()
      }
      await tx.paymentOperation.upsert({
        where: {
          provider_accountScopeId_operationKey: {
            provider: operationReservation.provider,
            accountScopeId: operationReservation.accountScopeId,
            operationKey: operationReservation.operationKey,
          },
        },
        create: operationReservation,
        update: {},
      })
      return reservedPayment
    })
  } catch (error) {
    if (!(error instanceof ManualChargeReplayMismatchError)) throw error
    return NextResponse.json(
      { error: "requestId was already used for different immutable charge details" },
      { status: 409 }
    )
  }
  if (payment.status === "SUCCEEDED") {
    return NextResponse.json({
      ok: true,
      replayed: true,
      payment: {
        id: payment.id,
        provider: payment.provider,
        amount: toMajorCurrencyAmount(payment.amount, payment.currency),
        status: payment.status,
        origin: payment.origin,
        collectionMethod: payment.collectionMethod,
      },
    })
  }
  if (payment.status === "FAILED") {
    return NextResponse.json(
      {
        error: payment.failureMessage || "The Ryft charge failed",
        paymentId: payment.id,
        retryableWithNewRequest: true,
      },
      { status: 400 }
    )
  }

  try {
    const result = await chargeRyftStoredPaymentMethod(chargeInput)
    const updated = await db.payment.findUniqueOrThrow({ where: { id: result.paymentId } })
    if (result.state !== "SUCCEEDED" || updated.status !== "SUCCEEDED") {
      return NextResponse.json(
        {
          error:
            "The Ryft charge is still being reconciled. Do not create another charge.",
          pending: true,
          paymentId: updated.id,
          providerPaymentSessionId: updated.providerPaymentSessionId,
          status: updated.status,
        },
        { status: 409 }
      )
    }
    return NextResponse.json({
      ok: true,
      payment: {
        id: updated.id,
        provider: updated.provider,
        amount: toMajorCurrencyAmount(updated.amount, updated.currency),
        status: updated.status,
        origin: updated.origin,
        collectionMethod: updated.collectionMethod,
      },
    })
  } catch {
    const current = await db.payment.findUnique({ where: { id: payment.id } })
    const terminal = current?.status === "FAILED"
    return NextResponse.json(
      {
        error: terminal
          ? current.failureMessage || "The Ryft charge failed"
          : "The Ryft charge outcome is being reconciled. Do not create another charge.",
        pending: !terminal,
        paymentId: payment.id,
        retryableWithNewRequest: terminal,
      },
      { status: terminal ? 400 : 409 }
    )
  }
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
    const locationId = typeof body?.locationId === "string" && body.locationId.trim() ? body.locationId.trim() : null
    const requestId = String(
      body?.requestId || request.headers.get("idempotency-key") || ""
    ).trim()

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
          paymentProvider: true,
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

    const provider = resolvePaymentProviderForStudio(studio)
    if (provider === "RYFT") {
      if (mode === "TAP_TO_PAY") {
        return NextResponse.json(
          {
            error:
              "Ryft Tap to Pay is not configured in this build. Use an authorized saved card or record an external payment.",
          },
          { status: 400 }
        )
      }
      return chargeRyftClientAccount({
        studioId: auth.studioId,
        initiatedByUserId: auth.userId,
        client,
        amountMajor,
        description,
        locationId,
        requestId,
      })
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
          provider: "STRIPE",
          providerAccountScopeId: paymentRoute.accountScopeId,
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
        provider: "STRIPE",
        providerAccountScopeId: paymentRoute.accountScopeId,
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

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
  isBackupStripeRequestedForStudio,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import { paymentLocationScopeKey } from "@/lib/payments/payment-routing"
import { resolvePaymentRouteFromDatabase } from "@/lib/payments/payment-routing-service"
import {
  providerRouteCutoverDecision,
  ProviderRouteCutoverError, providerRouteCutoverPublicMessage,
} from "@/lib/payments/provider-route-cutover"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"
import { chargeProviderSavedPaymentMethod } from "@/lib/payments/provider-saved-method-charge-service"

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
    const chargeAttemptId =
      typeof body?.chargeAttemptId === "string" ? body.chargeAttemptId.trim() : ""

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

    if (locationId) {
      const location = await db.location.findFirst({
        where: { id: locationId, studioId: studio.id, isActive: true },
        select: { id: true },
      })
      if (!location) {
        return NextResponse.json({ error: "Selected location is not available" }, { status: 400 })
      }
    }

    const providerEnvironment = paymentProviderRuntimeEnvironment()
    const configuredProviderRoutes = await db.paymentRoute.findMany({
      where: {
        studioId: studio.id,
        locationId,
        locationScopeKey: paymentLocationScopeKey(locationId),
        environment: providerEnvironment,
      },
      select: { purpose: true, currency: true },
    })
    let providerDecision
    try {
      providerDecision = providerRouteCutoverDecision({
        configuredRoutes: configuredProviderRoutes,
        requiredPurpose: mode === "CARD_ON_FILE" ? "OFF_SESSION" : "CARD_PRESENT",
        preferredCurrency: studio.stripeCurrency || "usd",
        emergencyBackupRequested: isBackupStripeRequestedForStudio(studio),
      })
    } catch (error) {
      if (error instanceof ProviderRouteCutoverError) {
        return NextResponse.json(
          { error: providerRouteCutoverPublicMessage(error), code: error.code },
          { status: 409 }
        )
      }
      throw error
    }

    if (providerDecision.useProviderLayer && mode === "TAP_TO_PAY") {
      return NextResponse.json(
        {
          error:
            "Card-present collection is configured for this location, but this server screen has no verified terminal handoff yet.",
          code: "PROVIDER_CARD_PRESENT_HANDOFF_REQUIRED",
        },
        { status: 409 }
      )
    }

    if (providerDecision.useProviderLayer) {
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(chargeAttemptId)) {
        return NextResponse.json(
          {
            error: "Refresh the payment screen and try the charge again.",
            code: "MANUAL_CHARGE_ATTEMPT_REQUIRED",
          },
          { status: 400 }
        )
      }
      const currency = providerDecision.currency
      const amount = toMinorCurrencyAmount(amountMajor, currency)
      try {
        const route = await resolvePaymentRouteFromDatabase({
          studioId: studio.id,
          locationId,
          currency,
          purpose: "OFF_SESSION",
          environment: providerEnvironment,
        })
        const charged = await chargeProviderSavedPaymentMethod({
          studioId: studio.id,
          clientId: client.id,
          initiatedByUserId: auth.userId,
          locationId,
          amountMinor: amount,
          currency,
          description:
            description || `Studio charge for ${client.firstName} ${client.lastName}`.trim(),
          origin: "INSTRUCTOR_CHARGE",
          purpose: "MANUAL_CUSTOMER_ACTION",
          operationKey: `dashboard-manual-charge:${studio.id}:${client.id}:${chargeAttemptId}`,
          route,
          metadata: { source: "provider_dashboard_manual_charge" },
          requestFingerprintPayload: {
            version: 1,
            purpose: "MANUAL_CUSTOMER_ACTION",
            studioId: studio.id,
            clientId: client.id,
            locationId,
            amountMinor: amount,
            currency,
            description,
            chargeAttemptId,
          },
          localMetadata: {
            initiatedByUserId: auth.userId,
          },
        })
        if (charged.status !== "SUCCEEDED") {
          return NextResponse.json(
            {
              error:
                charged.status === "OUTCOME_UNKNOWN"
                  ? "The provider outcome is uncertain. Do not retry this charge until it is reconciled."
                  : charged.status === "REQUIRES_ACTION"
                    ? "The saved payment method requires customer action. No successful charge was recorded."
                    : "The saved payment method was not charged.",
              code: `PROVIDER_MANUAL_CHARGE_${charged.status}`,
              paymentId: charged.payment.id,
            },
            { status: 409 }
          )
        }
        return NextResponse.json({
          ok: true,
          payment: {
            id: charged.payment.id,
            amount: toMajorCurrencyAmount(charged.payment.amount, charged.payment.currency),
            status: charged.payment.status,
            origin: charged.payment.origin,
            collectionMethod: charged.payment.collectionMethod,
          },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to charge saved payment method"
        return NextResponse.json(
          {
            error: message,
            code:
              error && typeof error === "object" && "code" in error
                ? String(error.code)
                : "PROVIDER_MANUAL_CHARGE_FAILED",
          },
          { status: 409 }
        )
      }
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

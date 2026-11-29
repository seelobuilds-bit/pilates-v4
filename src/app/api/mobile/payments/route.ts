import { PaymentStatus, Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { normalizeCurrencyCode, toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { requireCustomerCardOnFilePaymentMethodForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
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

const ALLOWED_STATUSES = new Set<PaymentStatus>([
  "PENDING",
  "PROCESSING",
  "SUCCEEDED",
  "FAILED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
])

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded

    // Owner only, like the website: teachers may not see payments or charge a saved card.
    if (decoded.role !== "OWNER") {
      return NextResponse.json({ error: "Payments are available to the studio owner only" }, { status: 403 })
    }

    const studio = auth.studio
    const studioSummary = toMobileStudioSummary(studio)

    const statusRaw = String(request.nextUrl.searchParams.get("status") || "all").toUpperCase()
    const parsedStatus = ALLOWED_STATUSES.has(statusRaw as PaymentStatus) ? (statusRaw as PaymentStatus) : null
    const status: "all" | PaymentStatus = parsedStatus || "all"
    const search = String(request.nextUrl.searchParams.get("search") || "").trim()

    const where: Prisma.PaymentWhereInput = {
      studioId: studio.id,
    }

    if (parsedStatus) {
      where.status = parsedStatus
    }

    if (search) {
      where.OR = [
        { description: { contains: search, mode: "insensitive" } },
        { client: { firstName: { contains: search, mode: "insensitive" } } },
        { client: { lastName: { contains: search, mode: "insensitive" } } },
        { client: { email: { contains: search, mode: "insensitive" } } },
      ]
    }

    const payments = await db.payment.findMany({
      where,
      select: {
        id: true,
        amount: true,
        currency: true,
        status: true,
        description: true,
        createdAt: true,
        receiptUrl: true,
        failureMessage: true,
        refundedAmount: true,
        origin: true,
        collectionMethod: true,
        cardPresent: true,
        mobileTapToPayReference: true,
        provider: true,
        providerTransactionId: true,
        providerAccount: {
          select: {
            id: true,
            label: true,
            provider: true,
          },
        },
        initiatedByUser: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        _count: {
          select: {
            bookings: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 250,
    })

    const stats = payments.reduce(
      (acc, payment) => {
        acc.total += 1
        if (payment.status === "PENDING" || payment.status === "PROCESSING") acc.pending += 1
        if (payment.status === "SUCCEEDED") acc.succeeded += 1
        if (payment.status === "FAILED") acc.failed += 1
        if (payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED") acc.refunded += 1

        if (payment.status === "SUCCEEDED" || payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED") {
          acc.grossProcessed += toMajorCurrencyAmount(payment.amount, payment.currency)
        }

        if (payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED") {
          acc.refundedTotal += payment.refundedAmount ?? toMajorCurrencyAmount(payment.amount, payment.currency)
        }
        return acc
      },
      {
        total: 0,
        pending: 0,
        succeeded: 0,
        failed: 0,
        refunded: 0,
        grossProcessed: 0,
        refundedTotal: 0,
      }
    )

    return NextResponse.json({
      role: decoded.role,
      studio: studioSummary,
      status,
      stats,
      payments: payments.map((payment) => ({
        id: payment.id,
        amount: toMajorCurrencyAmount(payment.amount, payment.currency),
        currency: payment.currency,
        status: payment.status,
        description: payment.description,
        createdAt: payment.createdAt.toISOString(),
        receiptUrl: payment.receiptUrl,
        failureMessage: payment.failureMessage,
        refundedAmount: payment.refundedAmount,
        origin: payment.origin,
        collectionMethod: payment.collectionMethod,
        cardPresent: payment.cardPresent,
        mobileTapToPayReference: payment.mobileTapToPayReference,
        provider:
          payment.provider ||
          (payment.providerAccount ? payment.providerAccount.provider : null) ||
          null,
        providerAccount: payment.providerAccount,
        providerTransactionId: payment.providerTransactionId,
        bookingCount: payment._count.bookings,
        initiatedBy: payment.initiatedByUser
          ? `${payment.initiatedByUser.firstName} ${payment.initiatedByUser.lastName}`.trim()
          : null,
        client: {
          id: payment.client.id,
          firstName: payment.client.firstName,
          lastName: payment.client.lastName,
          email: payment.client.email,
        },
      })),
    })
  } catch (error) {
    console.error("Mobile payments error:", error)
    return NextResponse.json({ error: "Failed to load payments" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    // Owner only, like the website: teachers may not see payments or charge a saved card.
    if (decoded.role !== "OWNER") {
      return NextResponse.json({ error: "Payments are available to the studio owner only" }, { status: 403 })
    }

    const body = await request.json()
    const clientId = String(body?.clientId || "").trim()
    const mode = String(body?.mode || "CARD_ON_FILE").toUpperCase()
    const locationId = typeof body?.locationId === "string" && body.locationId.trim() ? body.locationId.trim() : null
    const description = String(body?.description || "").trim() || null
    const amountMajor = Number(body?.amount || 0)
    const chargeAttemptId =
      typeof body?.chargeAttemptId === "string"
        ? body.chargeAttemptId.trim()
        : ""

    if (!clientId) {
      return NextResponse.json({ error: "Client is required" }, { status: 400 })
    }
    if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
      return NextResponse.json({ error: "Amount must be greater than zero" }, { status: 400 })
    }
    if (mode !== "CARD_ON_FILE" && mode !== "TAP_TO_PAY") {
      return NextResponse.json({ error: "Unsupported collection mode" }, { status: 400 })
    }

    const studio = auth.studio
    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: studio.id,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        studioId: true,
        stripeCustomerId: true,
      },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const studioRecord = await db.studio.findUnique({
      where: { id: studio.id },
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
    })

    if (!studioRecord) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    if (locationId) {
      const locationExists = await db.location.findFirst({
        where: { id: locationId, studioId: studio.id },
        select: { id: true },
      })
      if (!locationExists) {
        return NextResponse.json({ error: "Location not found" }, { status: 404 })
      }
    }

    const providerRoutes = await db.paymentRoute.findMany({
      where: {
        studioId: studio.id,
        locationId,
        locationScopeKey: paymentLocationScopeKey(locationId),
        environment: paymentProviderRuntimeEnvironment(),
      },
      include: {
        providerAccount: {
          select: {
            status: true,
            acceptsNewPayments: true,
            capabilities: {
              select: { capability: true, status: true },
            },
          },
        },
      },
    })

    if (mode === "TAP_TO_PAY") {
      const now = new Date()
      const activeCardPresentRoute = providerRoutes.find((route) => {
        const available = new Set(
          route.providerAccount.capabilities
            .filter((entry) => entry.status === "AVAILABLE")
            .map((entry) => entry.capability)
        )
        return (
          route.purpose === "CARD_PRESENT" &&
          route.status === "ACTIVE" &&
          (!route.effectiveFrom || route.effectiveFrom <= now) &&
          (!route.effectiveUntil || route.effectiveUntil > now) &&
          route.providerAccount.status === "ACTIVE" &&
          route.providerAccount.acceptsNewPayments &&
          available.has("PAYMENTS") &&
          available.has("TERMINAL")
        )
      })
      if (!activeCardPresentRoute) {
        return NextResponse.json(
          {
            error:
              "Tap to Pay is not enabled for the selected location and payment provider.",
            code: "CARD_PRESENT_ROUTE_REQUIRED",
          },
          { status: 409 }
        )
      }
      return NextResponse.json(
        {
          error:
            "This provider supports card-present payments, but the mobile terminal presentation is not enabled yet. No payment was created.",
          code: "CARD_PRESENT_PRESENTATION_UNAVAILABLE",
        },
        { status: 409 }
      )
    }

    let providerDecision
    try {
      providerDecision = providerRouteCutoverDecision({
        configuredRoutes: providerRoutes.map((route) => ({
          purpose: route.purpose,
          currency: route.currency,
        })),
        requiredPurpose: "OFF_SESSION",
        preferredCurrency: studioRecord.stripeCurrency || "usd",
        emergencyBackupRequested:
          isBackupStripeRequestedForStudio(studioRecord),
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

    if (providerDecision.useProviderLayer) {
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(chargeAttemptId)) {
        return NextResponse.json(
          {
            error: "Refresh the payment form and try the charge again.",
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
          environment: paymentProviderRuntimeEnvironment(),
        })
        const charged = await chargeProviderSavedPaymentMethod({
          studioId: studio.id,
          clientId: client.id,
          initiatedByUserId:
            decoded.actorType === "USER" ? decoded.sub : null,
          locationId,
          amountMinor: amount,
          currency,
          description:
            description ||
            `Studio charge for ${client.firstName} ${client.lastName}`.trim(),
          origin: "INSTRUCTOR_CHARGE",
          purpose: "MANUAL_CUSTOMER_ACTION",
          operationKey: `mobile-manual-charge:${studio.id}:${client.id}:${chargeAttemptId}`,
          route,
          metadata: { source: "provider_mobile_manual_charge" },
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
            surface: "mobile_team_payments",
            initiatedByUserId:
              decoded.actorType === "USER" ? decoded.sub : null,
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
            status: charged.payment.status,
            amount: toMajorCurrencyAmount(
              charged.payment.amount,
              charged.payment.currency
            ),
            origin: charged.payment.origin,
            collectionMethod: charged.payment.collectionMethod,
          },
        })
      } catch (error) {
        return NextResponse.json(
          {
            error:
              error instanceof Error
                ? error.message
                : "Failed to charge the saved payment method",
            code:
              error && typeof error === "object" && "code" in error
                ? String(error.code)
                : "PROVIDER_MANUAL_CHARGE_FAILED",
          },
          { status: 409 }
        )
      }
    }

    const paymentRoute = resolveStripePaymentRoute(studioRecord, { locationId })
    const currency = normalizeCurrencyCode(paymentRoute.currency || studio.stripeCurrency)
    const amount = toMinorCurrencyAmount(amountMajor, currency)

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
        studioId: studio.id,
        clientId: client.id,
        initiatedByUserId: decoded.actorType === "USER" ? decoded.sub : null,
        amount,
        currency,
        status: "PROCESSING",
        description: description || "Instructor charge",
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
        legacyStudioStripeAccountId: studioRecord.stripeAccountId,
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
            studioId: studio.id,
            clientId: client.id,
            source: "mobile_manual_charge",
            ...getStripeMetadata(paymentRoute.processor),
          },
          expand: ["latest_charge"],
        },
        getStripeRequestOptions(runtime, { idempotencyKey: `mobile-manual-charge:${payment.id}` })
      )

      const latestCharge =
        typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null

      const updated = await db.payment.update({
        where: { id: payment.id },
        data: {
          status: intent.status === "succeeded" ? "SUCCEEDED" : "PROCESSING",
          stripePaymentIntentId: intent.id,
          stripeChargeId: latestCharge?.id || null,
          stripeConnectedAccountId: paymentRoute.accountScopeId,
          stripeProcessor: paymentRoute.processor,
          receiptUrl: latestCharge?.receipt_url || null,
          failureMessage: intent.last_payment_error?.message || null,
        },
      })

      return NextResponse.json({
        ok: true,
        payment: {
          id: updated.id,
          status: updated.status,
          amount: toMajorCurrencyAmount(updated.amount, updated.currency),
          origin: updated.origin,
          collectionMethod: updated.collectionMethod,
        },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to charge card on file"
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
    console.error("Mobile payments create error:", error)
    return NextResponse.json({ error: "Failed to create payment" }, { status: 500 })
  }
}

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
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { resolveRyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftStoredPaymentOperationReservation,
  chargeRyftStoredPaymentMethod,
} from "@/lib/provider-off-session-payments"
import {
  buildProviderManualChargePaymentId,
  validateManualChargeRequestId,
} from "@/lib/payments/manual-charge"

const ALLOWED_STATUSES = new Set<PaymentStatus>([
  "PENDING",
  "PROCESSING",
  "SUCCEEDED",
  "FAILED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
])

async function chargeRyftMobileClientAccount(input: {
  studioId: string
  initiatedByUserId: string | null
  studio: { id: string; stripeCurrency: string | null }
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
  const route = await resolveRyftPaymentRoute({
    studioId: input.studioId,
    locationId: input.locationId,
    currency: input.studio.stripeCurrency,
  })
  const currency = normalizeCurrencyCode(route.currency)
  const amount = toMinorCurrencyAmount(input.amountMajor, currency)
  if (!Number.isSafeInteger(amount) || amount < 30) {
    return NextResponse.json(
      { error: "Ryft charges must be at least 30 minor currency units" },
      { status: 400 }
    )
  }

  const authority = await db.paymentMethodReference.findFirst({
    where: {
      studioId: input.studioId,
      clientId: input.client.id,
      provider: "RYFT",
      accountScopeId: route.accountScopeId,
      status: "ACTIVE",
      reusable: true,
      consents: {
        some: {
          usage: "UNSCHEDULED",
          status: "ACTIVE",
          revokedAt: null,
        },
      },
    },
    include: {
      consents: {
        where: {
          usage: "UNSCHEDULED",
          status: "ACTIVE",
          revokedAt: null,
        },
        orderBy: { consentVersion: "desc" },
        take: 1,
      },
    },
    orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
  })
  const consent = authority?.consents[0]
  if (!authority || !consent) {
    return NextResponse.json(
      {
        error:
          "This client has not authorized a reusable Ryft card for unscheduled studio charges",
      },
      { status: 400 }
    )
  }

  const paymentId = buildProviderManualChargePaymentId({
    studioId: input.studioId,
    clientId: input.client.id,
    requestId: input.requestId,
    purpose: "mobile-manual-charge",
  })
  const description =
    input.description ||
    `Studio charge for ${input.client.firstName} ${input.client.lastName}`.trim()
  const checkoutContext = {
    kind: "mobile_manual_charge",
    requestId: input.requestId,
    locationId: input.locationId,
    storedCredentialUsage: "UNSCHEDULED",
    consentSource: "mobile_staff_saved_card",
  } satisfies Prisma.InputJsonObject
  const chargeInput = {
    paymentId,
    operationKey: `mobile-manual-charge:${input.requestId}`,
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
  const payment = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${paymentId}))::text AS "lock"`
    )
    const existing = await tx.payment.findUnique({ where: { id: paymentId } })
    if (
      existing &&
      (existing.studioId !== input.studioId ||
        existing.clientId !== input.client.id ||
        existing.provider !== "RYFT" ||
        existing.providerAccountScopeId !== route.accountScopeId ||
        existing.providerCustomerId !== authority.providerCustomerId ||
        existing.providerPaymentMethodId !== authority.providerPaymentMethodId ||
        Math.trunc(existing.amount) !== amount ||
        normalizeCurrencyCode(existing.currency) !== currency)
    ) {
      throw new Error(
        "requestId was already used for different immutable charge details"
      )
    }
    const reservedPayment =
      existing ||
      (await tx.payment.create({
        data: {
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
      }))
    const existingOperation = await tx.paymentOperation.findUnique({
      where: {
        provider_accountScopeId_operationKey: {
          provider: "RYFT",
          accountScopeId: route.accountScopeId,
          operationKey: operationReservation.operationKey,
        },
      },
    })
    if (!existingOperation) {
      await tx.paymentOperation.create({ data: operationReservation })
    } else if (
      existingOperation.paymentId !== reservedPayment.id ||
      existingOperation.requestFingerprint !==
        operationReservation.requestFingerprint
    ) {
      throw new Error(
        "requestId was already used for a different Ryft operation"
      )
    }
    return reservedPayment
  })

  if (payment.status === "SUCCEEDED") {
    return NextResponse.json({
      ok: true,
      replayed: true,
      payment: {
        id: payment.id,
        provider: payment.provider,
        status: payment.status,
        amount: toMajorCurrencyAmount(payment.amount, payment.currency),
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
    const updated = await db.payment.findUniqueOrThrow({
      where: { id: result.paymentId },
    })
    if (result.state !== "SUCCEEDED" || updated.status !== "SUCCEEDED") {
      return NextResponse.json(
        {
          error:
            "The Ryft charge is still being reconciled. Do not create another charge.",
          pending: true,
          doNotRetry: true,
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
        providerAccountScopeId: updated.providerAccountScopeId,
        providerPaymentSessionId: updated.providerPaymentSessionId,
        status: updated.status,
        amount: toMajorCurrencyAmount(updated.amount, updated.currency),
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
        doNotRetry: !terminal,
        paymentId: payment.id,
        retryableWithNewRequest: terminal,
      },
      { status: terminal ? 400 : 409 }
    )
  }
}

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

    if (decoded.role !== "OWNER") {
      return NextResponse.json({ error: "Only studio owners can create client charges" }, { status: 403 })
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
        provider: true,
        providerAccountScopeId: true,
        providerPaymentSessionId: true,
        providerTransactionId: true,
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
        provider: payment.provider,
        providerAccountScopeId: payment.providerAccountScopeId,
        providerPaymentSessionId: payment.providerPaymentSessionId,
        providerTransactionId: payment.providerTransactionId,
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
    if (decoded.role !== "OWNER") {
      return NextResponse.json({ error: "Only studio owners can create client charges" }, { status: 403 })
    }

    const body = await request.json()
    const clientId = String(body?.clientId || "").trim()
    const mode = String(body?.mode || "CARD_ON_FILE").toUpperCase()
    const locationId = typeof body?.locationId === "string" && body.locationId.trim() ? body.locationId.trim() : null
    const description = String(body?.description || "").trim() || null
    const amountMajor = Number(body?.amount || 0)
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
    })

    if (!studioRecord) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    let paymentProvider: "STRIPE" | "RYFT"
    try {
      paymentProvider = resolvePaymentProviderForStudio(studioRecord)
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "The studio payment provider is not configured",
        },
        { status: 503 }
      )
    }
    if (paymentProvider === "RYFT") {
      if (mode === "TAP_TO_PAY") {
        return NextResponse.json(
          {
            error:
              "Ryft Tap to Pay is not configured in this build. Use an authorized saved card or record an external payment.",
          },
          { status: 400 }
        )
      }
      return chargeRyftMobileClientAccount({
        studioId: studio.id,
        initiatedByUserId: decoded.actorType === "USER" ? decoded.sub : null,
        studio: studioRecord,
        client,
        amountMajor,
        description,
        locationId,
        requestId,
      })
    }

    const paymentRoute = resolveStripePaymentRoute(studioRecord, { locationId })
    const currency = normalizeCurrencyCode(paymentRoute.currency || studio.stripeCurrency)
    const amount = toMinorCurrencyAmount(amountMajor, currency)

    if (mode === "TAP_TO_PAY") {
      const payment = await db.payment.create({
        data: {
          studioId: studio.id,
          clientId: client.id,
          initiatedByUserId: decoded.actorType === "USER" ? decoded.sub : null,
          amount,
          currency,
          status: "PENDING",
          provider: "STRIPE",
          providerAccountScopeId: paymentRoute.accountScopeId,
          description: description || "In-person collection",
          origin: "TAP_TO_PAY",
          collectionMethod: "TAP_TO_PAY",
          cardPresent: false,
          mobileTapToPayReference: `tap_${Date.now().toString(36)}`,
          stripeConnectedAccountId: paymentRoute.accountScopeId,
          stripeProcessor: paymentRoute.processor,
        },
      })

      return NextResponse.json({
        ok: true,
        payment: {
          id: payment.id,
          status: payment.status,
          amount: toMajorCurrencyAmount(payment.amount, payment.currency),
          origin: payment.origin,
          collectionMethod: payment.collectionMethod,
          cardPresent: payment.cardPresent,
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
        studioId: studio.id,
        clientId: client.id,
        initiatedByUserId: decoded.actorType === "USER" ? decoded.sub : null,
        amount,
        currency,
        status: "PROCESSING",
        provider: "STRIPE",
        providerAccountScopeId: paymentRoute.accountScopeId,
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
          provider: "STRIPE",
          providerAccountScopeId: paymentRoute.accountScopeId,
          providerPaymentSessionId: intent.id,
          providerTransactionId: latestCharge?.id || null,
          providerCustomerId: customerId,
          providerPaymentMethodId: paymentMethodId,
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

import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { resolveCustomerCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import {
  type BookingFlowMode,
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import {
  buildCreditPurchaseSettlementPlan,
  buildCreditPurchaseProviderMetadata,
  hashCreditPurchaseStoredSettlementPlan,
  parseCreditPurchaseStoredSettlementPlan,
  type CreditPurchaseSettlementPlanV1,
} from "@/lib/credit-purchase-settlement-plan"

function normalizeRequestedBookingType(value: unknown, fallback: BookingFlowMode): BookingFlowMode {
  if (value === "intro" || value === "single" || value === "recurring" || value === "pack") {
    return value
  }
  return fallback
}

function normalizeRequestedPackSize(value: unknown, allowedPackSizes: number[]) {
  const parsed = Number(value)
  return allowedPackSizes.includes(parsed) ? parsed : allowedPackSizes[0] || 1
}

function addBillingInterval(start: Date, interval: "week" | "month", count: number) {
  const next = new Date(start)
  if (interval === "month") {
    next.setMonth(next.getMonth() + count)
  } else {
    next.setDate(next.getDate() + count * 7)
  }
  return next
}

function normalizePurchaseAttemptId(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return /^[A-Za-z0-9_-]{16,100}$/.test(normalized) ? normalized : null
}

function assertReusablePaymentMatchesPlan(
  payment: {
    id: string
    amount: number
    currency: string
    status: string
    stripePaymentIntentId: string | null
    stripeConnectedAccountId: string | null
    stripeProcessor: string
    bookingSettlementPlan: Prisma.JsonValue | null
    bookingSettlementPlanHash: string | null
  },
  expectedPlan: CreditPurchaseSettlementPlanV1,
  expectedPlanHash: string
) {
  const storedPlan = parseCreditPurchaseStoredSettlementPlan(
    payment.bookingSettlementPlan
  )
  if (
    storedPlan.kind !== "credit_purchase" ||
    hashCreditPurchaseStoredSettlementPlan(storedPlan) !== expectedPlanHash ||
    payment.bookingSettlementPlanHash !== expectedPlanHash ||
    JSON.stringify(storedPlan) !== JSON.stringify(expectedPlan) ||
    payment.amount !== expectedPlan.paymentAmountMinor ||
    normalizeCurrencyCode(payment.currency) !== expectedPlan.currency ||
    payment.stripeProcessor !== expectedPlan.processor ||
    payment.stripeConnectedAccountId !== expectedPlan.accountScopeId ||
    payment.status === "REFUNDED" ||
    payment.status === "PARTIALLY_REFUNDED"
  ) {
    throw new Error(
      "This credit-purchase attempt no longer matches its original payment. Start a new checkout."
    )
  }
  return storedPlan
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const locationId = typeof body?.locationId === "string" ? body.locationId : null
    const classTypeId = typeof body?.classTypeId === "string" ? body.classTypeId : null
    const rawBookingType = body?.bookingType
    const rawOfferId = typeof body?.offerId === "string" ? body.offerId : null
    const rawPackSize = body?.packSize
    const rawAutoRenew = body?.autoRenew
    const purchaseAttemptId = normalizePurchaseAttemptId(body?.purchaseAttemptId)

    if (!locationId || !classTypeId || !purchaseAttemptId) {
      return NextResponse.json(
        { error: "Location, credit type, and a purchase attempt are required" },
        { status: 400 }
      )
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        stripeAccountId: true,
        stripeChargesEnabled: true,
        backupStripeEnabled: true,
        stripePayoutsEnabled: true,
        stripeOnboardingComplete: true,
        stripeCurrency: true,
        locationScopedCreditsEnabled: true,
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
        appConfig: {
          select: {
            bookingFlowConfig: true,
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in before buying credits" }, { status: 401 })
    }

    const [client, location, classType] = await Promise.all([
      db.client.findFirst({
        where: { id: decoded.clientId, studioId: studio.id },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          stripeCustomerId: true,
        },
      }),
      db.location.findFirst({
        where: { id: locationId, studioId: studio.id, isActive: true },
        select: { id: true, name: true },
      }),
      db.classType.findFirst({
        where: { id: classTypeId, studioId: studio.id, isActive: true },
        select: {
          id: true,
          name: true,
          price: true,
          bookingFlowConfig: true,
        },
      }),
    ])

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }
    if (!location) {
      return NextResponse.json({ error: "Location not found" }, { status: 404 })
    }
    if (!classType) {
      return NextResponse.json({ error: "Credit type not found" }, { status: 404 })
    }

    const paymentRoute = resolveStripePaymentRoute(studio, {
      locationId: location.id,
      currency: studio.stripeCurrency,
    })
    try {
      await verifyStripePaymentRouteCanCharge(paymentRoute)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "This studio has not set up payments for the selected location yet" },
        { status: 400 }
      )
    }
    if (!paymentRoute.accountScopeId) {
      return NextResponse.json(
        { error: "The payment account could not be identified" },
        { status: 400 }
      )
    }
    const accountScopeId = paymentRoute.accountScopeId

    const bookingFlow = resolveClassBookingFlowForLocation({
      studioConfig: studio.appConfig?.bookingFlowConfig,
      classOverride: classType.bookingFlowConfig,
      locationId: location.id,
      locationName: location.name,
    })
    const bookingType = normalizeRequestedBookingType(rawBookingType, bookingFlow.defaultMode)
    if (!isBookingTypeAllowed(bookingFlow, bookingType)) {
      return NextResponse.json({ error: "This credit option is not available" }, { status: 400 })
    }

    const bookingOffer = resolveBookingFlowOffer(bookingFlow, bookingType, rawOfferId)
    if (!bookingOffer) {
      return NextResponse.json({ error: "This credit offer is not available" }, { status: 400 })
    }

    const packSize =
      (bookingType === "pack" || bookingType === "intro") && "packSize" in bookingOffer
        ? bookingOffer.packSize
        : normalizeRequestedPackSize(rawPackSize, bookingFlow.packSizes)
    const autoRenew =
      bookingType === "pack" && "autoRenewEnabled" in bookingOffer
        ? bookingOffer.autoRenewEnabled && rawAutoRenew === true
        : bookingType === "pack"
          ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
          : false
    const autoRenewRequested = autoRenew === true

    if (bookingType === "intro") {
      const [previousBooking, previousIntroGrant] = await Promise.all([
        db.booking.findFirst({
          where: {
            clientId: client.id,
            studioId: studio.id,
            status: { not: "CANCELLED" },
          },
          select: { id: true },
        }),
        db.clientCreditGrant.findFirst({
          where: {
            clientId: client.id,
            studioId: studio.id,
            kind: ClientCreditGrantKind.PACK,
            metadata: {
              path: ["bookingType"],
              equals: "intro",
            },
          },
          select: { id: true },
        }).catch(() => null),
      ])

      if (previousBooking || previousIntroGrant) {
        return NextResponse.json(
          { error: "Sorry, intro offers are only available before your first booking." },
          { status: 400 }
        )
      }
    }

    if (bookingType === "recurring") {
      if (!("billingInterval" in bookingOffer)) {
        return NextResponse.json({ error: "This membership offer is not available" }, { status: 400 })
      }
      const existingMembership = await db.clientBookingPlan.findFirst({
        where: {
          studioId: studio.id,
          clientId: client.id,
          kind: "MEMBERSHIP",
          title: bookingOffer.label,
          locationId: location.id,
          status: { in: ["active", "pending_payment", "ending"] },
        },
        select: { id: true },
      })
      if (existingMembership) {
        return NextResponse.json(
          { error: "You already have this membership on your account" },
          { status: 400 }
        )
      }
    }

    const runtime = getStripeRuntimeForRoute(paymentRoute)
    const stripe = runtime.stripe
    const stripeCustomerId = await ensureStripeCustomerForRuntime({
      runtime,
      legacyStudioStripeAccountId: studio.stripeAccountId,
      client: {
        id: client.id,
        email: client.email,
        firstName: client.firstName,
        lastName: client.lastName,
        studioId: studio.id,
        stripeCustomerId: client.stripeCustomerId,
      },
    })
    const savedCard = await resolveCustomerCardOnFileForRuntime({
      runtime,
      customerId: stripeCustomerId,
    }).catch((error) => {
      console.error("Failed to resolve saved card for credit checkout:", error)
      return null
    })

    const currency = normalizeCurrencyCode(paymentRoute.currency || studio.stripeCurrency)
    let creditsPurchased = 1
    if (bookingType === "pack" || bookingType === "intro") {
      creditsPurchased = packSize
    } else if (bookingType === "recurring" && "creditsPerInterval" in bookingOffer) {
      creditsPurchased = bookingOffer.creditsPerInterval || 1
    }

    const totalAmount = calculateBookingFlowPrice({
      basePrice: classType.price,
      bookingType,
      flow: bookingFlow,
      packSize,
      offerId: bookingOffer.id,
    })
    const amountMinor = toMinorCurrencyAmount(totalAmount, currency)
    const intervalStart = new Date()
    const intervalEnd =
      bookingType === "recurring" && "billingInterval" in bookingOffer
        ? addBillingInterval(intervalStart, bookingOffer.billingInterval, bookingOffer.intervalCount)
        : null
    const expiresAfterDays =
      (bookingType === "pack" || bookingType === "intro") &&
      "expiresAfterDays" in bookingOffer &&
      bookingOffer.expiresAfterDays
        ? bookingOffer.expiresAfterDays
        : null

    // The client lock makes purchaseAttemptId a local upsert key without a new
    // schema column. A repeated HTTP request reuses the same immutable Payment
    // and Stripe idempotency key; a changed request cannot reuse the attempt.
    const durable = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Client" WHERE id = ${client.id} AND "studioId" = ${studio.id} FOR UPDATE`
      )
      const attempts = await tx.payment.findMany({
        where: {
          studioId: studio.id,
          clientId: client.id,
          bookingSettlementPlan: {
            path: ["purchaseAttemptId"],
            equals: purchaseAttemptId,
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          bookingSettlementPlan: true,
          bookingSettlementPlanHash: true,
        },
      })
      if (attempts.length > 1) {
        throw new Error("Duplicate local credit-purchase attempts require manual review")
      }

      if (attempts[0]) {
        const stored = parseCreditPurchaseStoredSettlementPlan(
          attempts[0].bookingSettlementPlan
        )
        if (stored.kind !== "credit_purchase") {
          throw new Error("The purchase attempt is reserved by a historical resolution")
        }
        const expectedPlan = buildCreditPurchaseSettlementPlan({
          ...stored,
          paymentId: attempts[0].id,
          studioId: studio.id,
          clientId: client.id,
          locationId: location.id,
          locationName: location.name,
          classTypeId: classType.id,
          classTypeName: classType.name,
          currency,
          paymentAmountMinor: amountMinor,
          processor: paymentRoute.processor,
          accountScopeId,
          bookingType,
          offerId: bookingOffer.id,
          offerLabel: bookingOffer.label,
          creditsPurchased,
          autoRenew:
            bookingType === "recurring" ||
            (bookingType === "pack" && autoRenewRequested),
          packExpiresAfterDays: expiresAfterDays,
          recurringInterval:
            bookingType === "recurring" && "billingInterval" in bookingOffer
              ? bookingOffer.billingInterval
              : null,
          recurringIntervalCount:
            bookingType === "recurring" && "intervalCount" in bookingOffer
              ? bookingOffer.intervalCount
              : null,
          currentIntervalStart: stored.purchaseStartedAt,
          currentIntervalEnd:
            bookingType === "recurring"
              ? addBillingInterval(
                  new Date(stored.purchaseStartedAt),
                  "billingInterval" in bookingOffer
                    ? bookingOffer.billingInterval
                    : "week",
                  "intervalCount" in bookingOffer
                    ? bookingOffer.intervalCount
                    : 1
                ).toISOString()
              : null,
          nextChargeAt:
            bookingType === "recurring"
              ? addBillingInterval(
                  new Date(stored.purchaseStartedAt),
                  "billingInterval" in bookingOffer
                    ? bookingOffer.billingInterval
                    : "week",
                  "intervalCount" in bookingOffer
                    ? bookingOffer.intervalCount
                    : 1
                ).toISOString()
              : null,
        })
        const expectedPlanHash = hashCreditPurchaseStoredSettlementPlan(expectedPlan)
        assertReusablePaymentMatchesPlan(
          attempts[0],
          expectedPlan,
          expectedPlanHash
        )
        return {
          payment: attempts[0],
          plan: expectedPlan,
          planHash: expectedPlanHash,
        }
      }

      const payment = await tx.payment.create({
        data: {
          amount: amountMinor,
          currency,
          status: "PENDING",
          stripeConnectedAccountId: paymentRoute.accountScopeId,
          stripeProcessor: paymentRoute.processor,
          description: `${bookingOffer.label} credits - ${location.name}`,
          studioId: studio.id,
          clientId: client.id,
        },
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          bookingSettlementPlan: true,
          bookingSettlementPlanHash: true,
        },
      })
      const purchaseStartedAt = intervalStart.toISOString()
      const plan = buildCreditPurchaseSettlementPlan({
        purchaseAttemptId,
        purchaseStartedAt,
        paymentId: payment.id,
        studioId: studio.id,
        clientId: client.id,
        locationId: location.id,
        locationName: location.name,
        classTypeId: classType.id,
        classTypeName: classType.name,
        currency,
        paymentAmountMinor: amountMinor,
        processor: paymentRoute.processor,
        accountScopeId,
        bookingType,
        offerId: bookingOffer.id,
        offerLabel: bookingOffer.label,
        creditsPurchased,
        autoRenew:
          bookingType === "recurring" ||
          (bookingType === "pack" && autoRenewRequested),
        packExpiresAfterDays: expiresAfterDays,
        recurringInterval:
          bookingType === "recurring" && "billingInterval" in bookingOffer
            ? bookingOffer.billingInterval
            : null,
        recurringIntervalCount:
          bookingType === "recurring" && "intervalCount" in bookingOffer
            ? bookingOffer.intervalCount
            : null,
        currentIntervalStart: purchaseStartedAt,
        currentIntervalEnd: intervalEnd?.toISOString() || null,
        nextChargeAt: intervalEnd?.toISOString() || null,
      })
      const planHash = hashCreditPurchaseStoredSettlementPlan(plan)
      const persisted = await tx.payment.update({
        where: { id: payment.id },
        data: {
          bookingSettlementPlan: plan,
          bookingSettlementPlanHash: planHash,
        },
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          bookingSettlementPlan: true,
          bookingSettlementPlanHash: true,
        },
      })
      return { payment: persisted, plan, planHash }
    }, { maxWait: 10_000, timeout: 30_000 })

    const stripeMetadata = buildCreditPurchaseProviderMetadata(
      durable.plan,
      durable.planHash
    )

    const paymentIntent = durable.payment.stripePaymentIntentId
      ? await stripe.paymentIntents.retrieve(
          durable.payment.stripePaymentIntentId,
          getStripeRequestOptions(runtime)
        )
      : await stripe.paymentIntents.create(
          {
            amount: durable.plan.paymentAmountMinor,
            currency: durable.plan.currency,
            customer: stripeCustomerId,
            automatic_payment_methods: {
              enabled: true,
              allow_redirects: "never",
            },
            setup_future_usage: "off_session",
            metadata: stripeMetadata,
          },
          getStripeRequestOptions(runtime, {
            idempotencyKey: `credit-purchase-intent:${durable.payment.id}:${purchaseAttemptId}`,
          })
        )

    if (
      paymentIntent.amount !== durable.plan.paymentAmountMinor ||
      normalizeCurrencyCode(paymentIntent.currency) !== durable.plan.currency ||
      paymentIntent.metadata?.paymentId !== durable.payment.id ||
      paymentIntent.metadata?.creditSettlementPlanHash !== durable.planHash ||
      paymentIntent.metadata?.creditPurchaseAttemptId !== purchaseAttemptId
    ) {
      throw new Error("Stripe returned a PaymentIntent for a different credit purchase")
    }

    await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${durable.payment.id} FOR UPDATE`
      )
      const current = await tx.payment.findUnique({
        where: { id: durable.payment.id },
        select: {
          stripePaymentIntentId: true,
          bookingSettlementPlan: true,
          bookingSettlementPlanHash: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
          amount: true,
          currency: true,
          status: true,
          id: true,
        },
      })
      if (!current) throw new Error("Credit purchase Payment disappeared")
      assertReusablePaymentMatchesPlan(current, durable.plan, durable.planHash)
      if (
        current.stripePaymentIntentId &&
        current.stripePaymentIntentId !== paymentIntent.id
      ) {
        throw new Error("Credit purchase Payment already owns another PaymentIntent")
      }
      if (!current.stripePaymentIntentId) {
        await tx.payment.update({
          where: { id: current.id },
          data: { stripePaymentIntentId: paymentIntent.id },
        })
      }
    })

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: durable.payment.id,
      connectedAccountId: runtime.connectedAccountId,
      publishableKey: runtime.publishableKey,
      amount: amountMinor,
      currency,
      savedCard,
      bookingType,
      offerId: bookingOffer.id,
      creditsPurchased,
      autoRenew: bookingType === "pack" ? autoRenew : bookingType === "recurring",
      locationName: location.name,
      classTypeName: classType.name,
    })
  } catch (error) {
    console.error("Error creating credit purchase intent:", error)
    return NextResponse.json({ error: "Failed to create credit purchase" }, { status: 500 })
  }
}

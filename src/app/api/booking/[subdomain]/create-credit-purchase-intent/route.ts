import { NextRequest, NextResponse } from "next/server"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { resolveCustomerCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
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
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { PAYMENT_PROVIDER_RYFT } from "@/lib/payments/provider"
import { resolveRyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftInitialRecurringDetail,
  createRyftCheckoutPayment,
  RyftPaymentOperationError,
  type RyftCheckoutContext,
} from "@/lib/ryft-payment-service"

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
    const rawExpectedCurrency = body?.currency
    const expectedCurrency =
      typeof rawExpectedCurrency === "string" && /^[a-z]{3}$/i.test(rawExpectedCurrency.trim())
        ? normalizeCurrencyCode(rawExpectedCurrency)
        : null
    if (rawExpectedCurrency !== undefined && !expectedCurrency) {
      return NextResponse.json({ error: "Payment currency is invalid" }, { status: 400 })
    }

    if (!locationId || !classTypeId) {
      return NextResponse.json({ error: "Location and credit type are required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        subdomain: true,
        paymentProvider: true,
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

    const provider = resolvePaymentProviderForStudio(studio)
    const stripePaymentRoute = provider === PAYMENT_PROVIDER_RYFT
      ? null
      : resolveStripePaymentRoute(studio, {
          locationId: location.id,
          currency: studio.stripeCurrency,
        })
    let ryftPaymentRoute: Awaited<ReturnType<typeof resolveRyftPaymentRoute>> | null = null
    if (provider === PAYMENT_PROVIDER_RYFT) {
      try {
        ryftPaymentRoute = await resolveRyftPaymentRoute({
          studioId: studio.id,
          locationId: location.id,
          ...(expectedCurrency ? { currency: expectedCurrency } : {}),
        })
      } catch (error) {
        return NextResponse.json(
          {
            error:
              error instanceof Error
                ? error.message
                : "Payment routing changed. Reload before continuing.",
          },
          { status: 409 }
        )
      }
    }
    if (stripePaymentRoute) {
      try {
        await verifyStripePaymentRouteCanCharge(stripePaymentRoute)
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "This studio has not set up payments for the selected location yet" },
          { status: 400 }
        )
      }
    }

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
        ? bookingOffer.autoRenewEnabled === true && rawAutoRenew === true
        : bookingType === "pack"
          ? bookingFlow.autoRenewPackEnabled && rawAutoRenew === true
          : false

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

    const runtime = stripePaymentRoute ? getStripeRuntimeForRoute(stripePaymentRoute) : null
    const stripe = runtime?.stripe || null
    const stripeCustomerId = runtime
      ? await ensureStripeCustomerForRuntime({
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
      : null
    const savedCard = runtime && stripeCustomerId
      ? await resolveCustomerCardOnFileForRuntime({
          runtime,
          customerId: stripeCustomerId,
        }).catch((error) => {
          console.error("Failed to resolve saved card for credit checkout:", error)
          return null
        })
      : null

    const currency = normalizeCurrencyCode(
      ryftPaymentRoute?.currency || stripePaymentRoute?.currency || studio.stripeCurrency
    )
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

    const checkoutContext: RyftCheckoutContext = {
      kind: "credits_only",
      storedCredentialUsage:
        bookingType === "recurring"
          ? "RECURRING"
          : bookingType === "pack" && autoRenew
            ? "UNSCHEDULED"
            : undefined,
      savedCredentialUsage:
        bookingType === "recurring" || (bookingType === "pack" && autoRenew)
          ? undefined
          : "UNSCHEDULED",
      consentSource:
        bookingType === "recurring"
          ? "credit_membership_checkout"
          : bookingType === "pack" && autoRenew
            ? "credit_pack_auto_renew_checkout"
            : undefined,
      requiresStoredCredential:
        bookingType === "recurring" || (bookingType === "pack" && autoRenew),
      purchaseKind: "credits_only",
      clientId: client.id,
      studioId: studio.id,
      locationId: location.id,
      locationName: location.name,
      classTypeId: classType.id,
      classTypeName: classType.name,
      bookingType,
      offerId: bookingOffer.id,
      offerLabel: bookingOffer.label,
      creditsPurchased,
      packSize: bookingType === "pack" || bookingType === "intro" ? packSize : null,
      autoRenew: bookingType === "pack" ? autoRenew : false,
      packExpiresAfterDays: expiresAfterDays,
      recurringInterval:
        bookingType === "recurring" && "billingInterval" in bookingOffer
          ? bookingOffer.billingInterval
          : null,
      recurringIntervalCount:
        bookingType === "recurring" && "intervalCount" in bookingOffer
          ? bookingOffer.intervalCount
          : null,
      currentIntervalStart: intervalStart.toISOString(),
      currentIntervalEnd: intervalEnd?.toISOString() || null,
      nextChargeAt: intervalEnd?.toISOString() || null,
    }
    if (ryftPaymentRoute) {
      const checkout = await createRyftCheckoutPayment({
        studioId: studio.id,
        client: { ...client, studioId: studio.id },
        route: ryftPaymentRoute,
        amountMinor,
        currency,
        description: `${bookingOffer.label} credits - ${location.name}`,
        checkoutContext,
        paymentType:
          bookingType === "recurring"
            ? "Recurring"
            : bookingType === "pack" && autoRenew
              ? "Unscheduled"
              : "Standard",
        rebillingDetail:
          bookingType === "recurring" && intervalEnd
            ? buildRyftInitialRecurringDetail({ intervalStart, intervalEnd })
            : undefined,
        returnUrl: `${request.nextUrl.origin}/${subdomain}/account`,
        merchantName: studio.name,
      })
      return NextResponse.json({
        ...checkout,
        bookingType,
        offerId: bookingOffer.id,
        creditsPurchased,
        autoRenew: bookingType === "pack" ? autoRenew : bookingType === "recurring",
        locationName: location.name,
        classTypeName: classType.name,
      })
    }
    if (!stripe || !runtime || !stripePaymentRoute || !stripeCustomerId) {
      throw new Error("Stripe payment runtime is unavailable")
    }

    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        automatic_payment_methods: {
          enabled: true,
          allow_redirects: "never",
        },
        setup_future_usage: "off_session",
        metadata: {
          purchaseKind: "credits_only",
          clientId: client.id,
          studioId: studio.id,
          locationId: location.id,
          locationName: location.name,
          classTypeId: classType.id,
          classTypeName: classType.name,
          bookingType,
          offerId: bookingOffer.id,
          offerLabel: bookingOffer.label,
          creditsPurchased: String(creditsPurchased),
          packSize: bookingType === "pack" || bookingType === "intro" ? String(packSize) : "",
          autoRenew: bookingType === "pack" ? String(autoRenew) : "",
          packExpiresAfterDays: expiresAfterDays ? String(expiresAfterDays) : "",
          recurringInterval: bookingType === "recurring" && "billingInterval" in bookingOffer ? bookingOffer.billingInterval : "",
          recurringIntervalCount: bookingType === "recurring" && "intervalCount" in bookingOffer ? String(bookingOffer.intervalCount) : "",
          currentIntervalStart: intervalStart.toISOString(),
          currentIntervalEnd: intervalEnd ? intervalEnd.toISOString() : "",
          nextChargeAt: intervalEnd ? intervalEnd.toISOString() : "",
          ...getStripeMetadata(stripePaymentRoute.processor),
        },
      },
      getStripeRequestOptions(runtime)
    )

    const payment = await db.payment.create({
      data: {
        amount: amountMinor,
        currency,
        status: "PENDING",
        provider: "STRIPE",
        providerAccountScopeId: stripePaymentRoute.accountScopeId,
        stripePaymentIntentId: paymentIntent.id,
        stripeConnectedAccountId: stripePaymentRoute.accountScopeId,
        stripeProcessor: stripePaymentRoute.processor,
        description: `${bookingOffer.label} credits - ${location.name}`,
        studioId: studio.id,
        clientId: client.id,
      },
    })

    return NextResponse.json({
      provider: "STRIPE",
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      connectedAccountId: runtime.connectedAccountId,
      publishableKey: runtime.publishableKey,
      amount: amountMinor,
      currency,
      savedCard,
      savedPaymentMethod: savedCard,
      bookingType,
      offerId: bookingOffer.id,
      creditsPurchased,
      autoRenew: bookingType === "pack" ? autoRenew : bookingType === "recurring",
      locationName: location.name,
      classTypeName: classType.name,
    })
  } catch (error) {
    console.error("Error creating credit purchase intent:", error)
    if (error instanceof RyftPaymentOperationError && !error.ambiguous) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to create credit purchase" }, { status: 500 })
  }
}

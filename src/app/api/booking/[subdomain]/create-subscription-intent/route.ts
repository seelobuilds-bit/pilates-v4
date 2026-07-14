import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientToken } from "@/lib/client-auth"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { ensureStripeCustomerForRuntime } from "@/lib/stripe-customers"
import { resolveCustomerCardOnFileForRuntime } from "@/lib/stripe-card-on-file"
import {
  verifyStripePaymentRouteCanCharge,
  getStripeMetadata,
  getStripeRequestOptions,
  getStripeRuntimeForRoute,
  resolveStripePaymentRoute,
} from "@/lib/stripe-payment-processor"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"
import { PAYMENT_PROVIDER_RYFT } from "@/lib/payments/provider"
import { resolveRyftPaymentRoute } from "@/lib/ryft-payment-routing"
import {
  buildRyftInitialRecurringDetail,
  createRyftCheckoutPayment,
  RyftPaymentOperationError,
} from "@/lib/ryft-payment-service"
import { buildNextVaultBillingDate } from "@/lib/commerce-payment-context"

// POST - Create a PaymentIntent for subscription payment
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params

    // Authenticate before touching payment setup so unauthenticated requests fail cleanly.
    const decoded = await verifyClientToken(subdomain)
    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    // Get studio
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

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const client = await db.client.findUnique({
      where: { id: decoded.clientId },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const body = await request.json()
    const { planId, interval, currency: rawExpectedCurrency } = body
    const expectedCurrency =
      typeof rawExpectedCurrency === "string" && /^[a-z]{3}$/i.test(rawExpectedCurrency.trim())
        ? normalizeCurrencyCode(rawExpectedCurrency)
        : null
    if (rawExpectedCurrency !== undefined && !expectedCurrency) {
      return NextResponse.json({ error: "Payment currency is invalid" }, { status: 400 })
    }

    if (interval !== "monthly" && interval !== "yearly") {
      return NextResponse.json({ error: "Invalid billing interval" }, { status: 400 })
    }

    const provider = resolvePaymentProviderForStudio(studio)
    const stripePaymentRoute = provider === PAYMENT_PROVIDER_RYFT
      ? null
      : resolveStripePaymentRoute(studio)
    let ryftPaymentRoute: Awaited<ReturnType<typeof resolveRyftPaymentRoute>> | null = null
    if (provider === PAYMENT_PROVIDER_RYFT) {
      try {
        ryftPaymentRoute = await resolveRyftPaymentRoute({
          studioId: studio.id,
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
        return NextResponse.json({
          error: error instanceof Error ? error.message : "This studio has not set up payments yet"
        }, { status: 400 })
      }
    }

    // Get plan
    const plan = await db.vaultSubscriptionPlan.findFirst({
      where: { id: planId, studioId: studio.id },
    })

    if (!plan || !plan.isActive) {
      return NextResponse.json({ error: "Plan not found or inactive" }, { status: 404 })
    }

    // Check if already subscribed
    const now = new Date()
    const existingSubscription = await db.vaultSubscriber.findFirst({
      where: {
        clientId: client.id,
        planId: plan.id,
        OR: [
          { status: "active" },
          { status: "cancelled", currentPeriodEnd: { gt: now } },
        ],
      }
    })

    if (existingSubscription) {
      return NextResponse.json({ error: "Already subscribed or cancellation is pending for this plan" }, { status: 400 })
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
          console.error("Failed to resolve saved card for subscription checkout:", error)
          return null
        })
      : null

    // Calculate amount based on interval
    const price = interval === "yearly" ? plan.yearlyPrice : plan.monthlyPrice
    if (!price) {
      return NextResponse.json({ error: "Plan price not configured" }, { status: 400 })
    }
    const currency = normalizeCurrencyCode(
      ryftPaymentRoute?.currency || stripePaymentRoute?.currency || studio.stripeCurrency
    )
    const amountMinor = toMinorCurrencyAmount(price, currency)

    if (ryftPaymentRoute) {
      const intervalStart = new Date()
      const intervalEnd = buildNextVaultBillingDate(interval, intervalStart)
      const checkout = await createRyftCheckoutPayment({
        studioId: studio.id,
        client: {
          id: client.id,
          email: client.email,
          firstName: client.firstName,
          lastName: client.lastName,
          phone: client.phone,
          studioId: studio.id,
        },
        route: ryftPaymentRoute,
        amountMinor,
        currency,
        description: `${plan.name} - ${interval === "yearly" ? "Annual" : "Monthly"} Subscription`,
        checkoutContext: {
          kind: "vault_subscription",
          storedCredentialUsage: "RECURRING",
          consentSource: "vault_subscription_checkout",
          requiresStoredCredential: true,
          clientId: client.id,
          studioId: studio.id,
          planId: plan.id,
          planName: plan.name,
          interval,
          type: "vault_subscription",
        },
        paymentType: "Recurring",
        rebillingDetail: buildRyftInitialRecurringDetail({
          intervalStart,
          intervalEnd,
        }),
        returnUrl: `${request.nextUrl.origin}/${subdomain}/account`,
        merchantName: studio.name,
        paymentOverrides: { origin: "IN_APP_PURCHASE" },
      })
      return NextResponse.json({ ...checkout, interval, planId: plan.id })
    }
    if (!stripe || !runtime || !stripePaymentRoute || !stripeCustomerId) {
      throw new Error("Stripe payment runtime is unavailable")
    }

    // Create PaymentIntent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountMinor,
      currency,
      customer: stripeCustomerId,
      automatic_payment_methods: {
        enabled: true,
        allow_redirects: "never",
      },
      setup_future_usage: "off_session",
      metadata: {
        clientId: client.id,
        studioId: studio.id,
        planId: plan.id,
        planName: plan.name,
        interval,
        type: "vault_subscription",
        ...getStripeMetadata(stripePaymentRoute.processor),
      },
    }, getStripeRequestOptions(runtime))

    // Create pending payment record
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
        description: `${plan.name} - ${interval === "yearly" ? "Annual" : "Monthly"} Subscription`,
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
    })
  } catch (error) {
    console.error("Error creating subscription payment intent:", error)
    if (error instanceof RyftPaymentOperationError && !error.ambiguous) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to create payment" }, { status: 500 })
  }
}

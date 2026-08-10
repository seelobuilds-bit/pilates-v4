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
import { currentVaultSubscriptionAccessWhere } from "@/lib/vault-access"
import { paymentLocationScopeKey } from "@/lib/payments/payment-routing"
import { paymentProviderRuntimeEnvironment } from "@/lib/payments/provider-platform-runtime"
import {
  legacyStudioStripeInfrastructureRetiredResponse,
  legacyStudioStripeInfrastructureEnabled,
} from "@/lib/payments/legacy-studio-stripe-infrastructure"

// POST - Create a PaymentIntent for subscription payment
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    if (!legacyStudioStripeInfrastructureEnabled()) {
      return legacyStudioStripeInfrastructureRetiredResponse()
    }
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

    if (client.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid client scope" }, { status: 400 })
    }

    const exactProviderRoute = await db.paymentRoute.findFirst({
      where: {
        studioId: studio.id,
        locationId: null,
        locationScopeKey: paymentLocationScopeKey(null),
        environment: paymentProviderRuntimeEnvironment(),
      },
      select: { id: true },
    })
    if (exactProviderRoute) {
      return NextResponse.json(
        {
          error:
            "This studio uses provider-neutral Vault checkout. Refresh the subscription and continue through the secure provider page.",
          code: "PROVIDER_CHECKOUT_REQUIRED",
        },
        { status: 409 }
      )
    }

    const body = await request.json()
    const { planId, interval } = body

    if (interval !== "monthly" && interval !== "yearly") {
      return NextResponse.json({ error: "Invalid billing interval" }, { status: 400 })
    }

    const paymentRoute = resolveStripePaymentRoute(studio)
    try {
      await verifyStripePaymentRouteCanCharge(paymentRoute)
    } catch (error) {
      return NextResponse.json({
        error: error instanceof Error ? error.message : "This studio has not set up payments yet"
      }, { status: 400 })
    }

    // Get plan
    const plan = await db.vaultSubscriptionPlan.findFirst({
      where: { id: planId, studioId: studio.id },
    })

    if (!plan || !plan.isActive) {
      return NextResponse.json({ error: "Plan not found or inactive" }, { status: 404 })
    }

    if (plan.audience !== "CLIENTS" && plan.audience !== "ALL") {
      return NextResponse.json({ error: "Plan not found or inactive" }, { status: 404 })
    }

    // Check if already subscribed
    const now = new Date()
    const existingSubscription = await db.vaultSubscriber.findFirst({
      where: {
        clientId: client.id,
        planId: plan.id,
        ...currentVaultSubscriptionAccessWhere(now),
      }
    })

    if (existingSubscription) {
      return NextResponse.json({ error: "Already subscribed or cancellation is pending for this plan" }, { status: 400 })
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
      console.error("Failed to resolve saved card for subscription checkout:", error)
      return null
    })

    // Calculate amount based on interval
    const price = interval === "yearly" ? plan.yearlyPrice : plan.monthlyPrice
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
      return NextResponse.json({ error: "Plan price not configured" }, { status: 400 })
    }
    const currency = normalizeCurrencyCode(paymentRoute.currency || studio.stripeCurrency)
    const amountMinor = toMinorCurrencyAmount(price, currency)

    // Persist the local Payment before creating the provider object. The
    // Payment id is then an immutable webhook recovery key even if Stripe
    // succeeds before this request attaches the PaymentIntent id.
    const payment = await db.payment.create({
      data: {
        amount: amountMinor,
        currency,
        status: "PENDING",
        stripeConnectedAccountId: paymentRoute.accountScopeId,
        stripeProcessor: paymentRoute.processor,
        description: `${plan.name} - ${interval === "yearly" ? "Annual" : "Monthly"} Subscription`,
        studioId: studio.id,
        clientId: client.id,
      },
    })

    let paymentIntent
    try {
      paymentIntent = await stripe.paymentIntents.create({
        amount: amountMinor,
        currency,
        customer: stripeCustomerId,
        automatic_payment_methods: {
          enabled: true,
          allow_redirects: "always",
        },
        setup_future_usage: "off_session",
        metadata: {
          paymentId: payment.id,
          clientId: client.id,
          studioId: studio.id,
          planId: plan.id,
          planName: plan.name,
          interval,
          type: "vault_subscription",
          ...getStripeMetadata(paymentRoute.processor),
        },
      }, getStripeRequestOptions(runtime, {
        idempotencyKey: `vault-subscription-intent:${payment.id}:v1`,
      }))
    } catch (providerError) {
      await db.payment.updateMany({
        where: { id: payment.id, status: "PENDING", stripePaymentIntentId: null },
        data: {
          status: "FAILED",
          failureMessage: "Payment setup failed before a charge could be started.",
        },
      })
      throw providerError
    }

    await db.payment.update({
      where: { id: payment.id },
      data: { stripePaymentIntentId: paymentIntent.id },
    })

    return NextResponse.json({ 
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      connectedAccountId: runtime.connectedAccountId,
      publishableKey: runtime.publishableKey,
      amount: amountMinor,
      currency,
      savedCard,
    })
  } catch (error) {
    console.error("Error creating subscription payment intent:", error)
    return NextResponse.json({ error: "Failed to create payment" }, { status: 500 })
  }
}

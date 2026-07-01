import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getStripe } from "@/lib/stripe"
import { verifyClientToken } from "@/lib/client-auth"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { ensureStripeCustomerForConnectedAccount } from "@/lib/stripe-customers"
import { resolveCustomerCardOnFile } from "@/lib/stripe-card-on-file"
import { assertStripeAccountCanCharge, resolveStripeAccountFromStudio } from "@/lib/studio-stripe-accounts"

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
        stripeAccountId: true,
        stripeChargesEnabled: true,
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
    const { planId, interval } = body

    if (interval !== "monthly" && interval !== "yearly") {
      return NextResponse.json({ error: "Invalid billing interval" }, { status: 400 })
    }

    const paymentAccount = resolveStripeAccountFromStudio(studio)
    try {
      assertStripeAccountCanCharge(paymentAccount)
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

    const stripe = getStripe()

    const stripeCustomerId = await ensureStripeCustomerForConnectedAccount({
      stripe,
      stripeAccountId: paymentAccount.accountId!,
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
    const savedCard = await resolveCustomerCardOnFile({
      stripe,
      stripeAccountId: paymentAccount.accountId!,
      customerId: stripeCustomerId,
    }).catch((error) => {
      console.error("Failed to resolve saved card for subscription checkout:", error)
      return null
    })

    // Calculate amount based on interval
    const price = interval === "yearly" ? plan.yearlyPrice : plan.monthlyPrice
    if (!price) {
      return NextResponse.json({ error: "Plan price not configured" }, { status: 400 })
    }
    const currency = normalizeCurrencyCode(paymentAccount.currency || studio.stripeCurrency)
    const amountMinor = toMinorCurrencyAmount(price, currency)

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
      },
    }, {
      stripeAccount: paymentAccount.accountId!,
    })

    // Create pending payment record
    const payment = await db.payment.create({
      data: {
        amount: amountMinor,
        currency,
        status: "PENDING",
        stripePaymentIntentId: paymentIntent.id,
        stripeConnectedAccountId: paymentAccount.accountId,
        description: `${plan.name} - ${interval === "yearly" ? "Annual" : "Monthly"} Subscription`,
        studioId: studio.id,
        clientId: client.id,
      },
    })

    return NextResponse.json({ 
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      paymentId: payment.id,
      connectedAccountId: paymentAccount.accountId,
      amount: amountMinor,
      currency,
      savedCard,
    })
  } catch (error) {
    console.error("Error creating subscription payment intent:", error)
    return NextResponse.json({ error: "Failed to create payment" }, { status: 500 })
  }
}

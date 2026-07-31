import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_PRIMARY,
} from "@/lib/stripe-payment-processor"

const UPDATABLE_DUNNING_STATUSES = [
  "payment_method_required",
  "authentication_required",
  "paused",
] as const

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json().catch(() => null) as {
      action?: unknown
      planId?: unknown
      setupIntentId?: unknown
    } | null
    const action = body?.action
    const planId = typeof body?.planId === "string" ? body.planId : null
    if ((action !== "create" && action !== "confirm") || !planId) {
      return NextResponse.json({ error: "A valid action and planId are required." }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Please sign in to update this payment method." }, { status: 401 })
    }

    const plan = await db.clientBookingPlan.findFirst({
      where: {
        id: planId,
        studioId: studio.id,
        clientId: decoded.clientId,
        kind: "MEMBERSHIP",
        autoRenew: true,
        stripeProcessor: STRIPE_PROCESSOR_PRIMARY,
        stripeSubscriptionId: null,
        status: { in: [...UPDATABLE_DUNNING_STATUSES] },
      },
      include: {
        client: {
          select: {
            stripeCustomerId: true,
            stripeCustomers: {
              where: { stripeProcessor: STRIPE_PROCESSOR_PRIMARY },
              select: {
                stripeConnectedAccountId: true,
                stripeCustomerId: true,
              },
            },
          },
        },
      },
    })
    if (!plan || !plan.stripeConnectedAccountId) {
      return NextResponse.json({ error: "This membership is not eligible for a card update." }, { status: 404 })
    }
    const runtime = getStripeRuntime(STRIPE_PROCESSOR_PRIMARY, plan.stripeConnectedAccountId)
    const mappedCustomer = plan.client.stripeCustomers.find(
      (mapping) => mapping.stripeConnectedAccountId === runtime.accountScopeId
    )
    const customerId = mappedCustomer?.stripeCustomerId || plan.stripeCustomerId || plan.client.stripeCustomerId
    if (!customerId) {
      return NextResponse.json({ error: "The Stripe customer for this membership could not be found." }, { status: 409 })
    }

    if (action === "create") {
      const currentAttempt = await db.membershipBillingAttempt.findFirst({
        where: {
          clientBookingPlanId: plan.id,
          retryDecision: {
            in: ["PAYMENT_METHOD_REQUIRED", "AUTHENTICATION_REQUIRED", "SUBSCRIPTION_PAUSED"],
          },
          resolvedAt: null,
        },
        orderBy: [{ billingPeriodStart: "desc" }, { attemptNumber: "desc" }],
        select: { id: true },
      })
      if (!currentAttempt) {
        return NextResponse.json({ error: "No unresolved billing action was found." }, { status: 409 })
      }
      const setupIntent = await runtime.stripe.setupIntents.create(
        {
          customer: customerId,
          usage: "off_session",
          payment_method_types: ["card"],
          metadata: {
            type: "membership_payment_method_update",
            studioId: studio.id,
            clientId: decoded.clientId,
            bookingPlanId: plan.id,
            billingAttemptId: currentAttempt.id,
          },
        },
        getStripeRequestOptions(runtime, {
          idempotencyKey: `membership-payment-method:${currentAttempt.id}`,
        })
      )
      if (!setupIntent.client_secret) {
        throw new Error("Stripe did not return a SetupIntent client secret")
      }
      return NextResponse.json({
        clientSecret: setupIntent.client_secret,
        publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
        connectedAccountId: runtime.accountScopeId,
      }, { headers: { "Cache-Control": "no-store" } })
    }

    const setupIntentId = typeof body?.setupIntentId === "string" ? body.setupIntentId : null
    if (!setupIntentId) {
      return NextResponse.json({ error: "setupIntentId is required." }, { status: 400 })
    }
    const setupIntent = await runtime.stripe.setupIntents.retrieve(
      setupIntentId,
      getStripeRequestOptions(runtime)
    )
    const paymentMethodId =
      typeof setupIntent.payment_method === "string"
        ? setupIntent.payment_method
        : setupIntent.payment_method?.id || null
    if (
      setupIntent.status !== "succeeded" ||
      !paymentMethodId ||
      setupIntent.customer !== customerId ||
      setupIntent.metadata?.type !== "membership_payment_method_update" ||
      setupIntent.metadata?.studioId !== studio.id ||
      setupIntent.metadata?.clientId !== decoded.clientId ||
      setupIntent.metadata?.bookingPlanId !== plan.id
    ) {
      return NextResponse.json({ error: "Stripe has not confirmed this payment-method update." }, { status: 409 })
    }

    const update = await db.clientBookingPlan.updateMany({
      where: {
        id: plan.id,
        studioId: studio.id,
        clientId: decoded.clientId,
        status: { in: [...UPDATABLE_DUNNING_STATUSES] },
      },
      data: {
        stripePaymentMethodId: paymentMethodId,
        status: "manual_review",
        nextChargeAt: null,
        billingFailureMessage: "The member updated their payment method. Studio review is required before billing resumes.",
      },
    })
    if (update.count !== 1) {
      return NextResponse.json({ error: "The membership changed while the card was being updated." }, { status: 409 })
    }
    return NextResponse.json({
      success: true,
      message: "Payment method updated. The studio will review the membership before billing resumes.",
    })
  } catch (error) {
    console.error("Membership payment-method update failed", error)
    return NextResponse.json({ error: "The payment method could not be updated." }, { status: 500 })
  }
}

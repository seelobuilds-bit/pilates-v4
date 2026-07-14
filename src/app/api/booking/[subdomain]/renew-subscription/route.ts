import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientToken } from "@/lib/client-auth"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"
import { recordRyftStoredPaymentConsent } from "@/lib/ryft-consent-service"

// POST - Resume subscription auto-renew before current period ends
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const { subscriptionId } = body

    if (!subscriptionId) {
      return NextResponse.json({ error: "Subscription ID required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        subdomain: true,
        stripeAccountId: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientToken(subdomain)
    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const subscription = await db.vaultSubscriber.findUnique({
      where: { id: subscriptionId },
      include: {
        plan: {
          select: {
            studioId: true,
          },
        },
      },
    })

    if (!subscription) {
      return NextResponse.json({ error: "Subscription not found" }, { status: 404 })
    }

    if (subscription.clientId !== decoded.clientId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 })
    }

    if (subscription.plan.studioId !== studio.id) {
      return NextResponse.json({ error: "Subscription does not belong to this studio" }, { status: 403 })
    }

    if (subscription.status === "active") {
      return NextResponse.json({
        success: true,
        message: "Subscription is already active.",
      })
    }

    if (subscription.status !== "cancelled") {
      return NextResponse.json({ error: "Only cancelled subscriptions can be resumed" }, { status: 400 })
    }

    if (new Date(subscription.currentPeriodEnd) <= new Date()) {
      return NextResponse.json(
        { error: "Subscription period already ended. Please purchase a new subscription." },
        { status: 400 }
      )
    }

    const accountScopeId = subscription.stripeConnectedAccountId || studio.stripeAccountId
    if (
      subscription.paymentProvider === "STRIPE" &&
      subscription.stripeSubscriptionId &&
      accountScopeId
    ) {
      const runtime = getStripeRuntime(subscription.stripeProcessor, accountScopeId)
      const stripe = runtime.stripe
      await stripe.subscriptions.update(
        subscription.stripeSubscriptionId,
        { cancel_at_period_end: false },
        getStripeRequestOptions(runtime)
      )
    }

    const resumedAt = new Date()
    await db.$transaction(async (tx) => {
      if (subscription.paymentProvider === "RYFT") {
        if (
          !subscription.clientId ||
          !subscription.providerAccountScopeId ||
          !subscription.providerCustomerId ||
          !subscription.providerPaymentMethodId ||
          !subscription.initialProviderPaymentId
        ) {
          throw new Error("Ryft subscription payment authority is incomplete")
        }
        const method = await tx.paymentMethodReference.findFirst({
          where: {
            provider: "RYFT",
            accountScopeId: subscription.providerAccountScopeId,
            providerCustomerId: subscription.providerCustomerId,
            providerPaymentMethodId: subscription.providerPaymentMethodId,
            clientId: subscription.clientId,
            studioId: studio.id,
            status: "ACTIVE",
            reusable: true,
          },
        })
        if (!method) throw new Error("Ryft reusable payment method is no longer active")
        const previousConsent = await tx.storedPaymentConsent.findFirst({
          where: {
            provider: "RYFT",
            accountScopeId: subscription.providerAccountScopeId,
            providerPaymentMethodId: subscription.providerPaymentMethodId,
            initialProviderPaymentId: subscription.initialProviderPaymentId,
            clientId: subscription.clientId,
            studioId: studio.id,
            usage: "RECURRING",
          },
          orderBy: { consentVersion: "desc" },
        })
        if (!previousConsent) throw new Error("Ryft recurring consent is missing")
        await recordRyftStoredPaymentConsent(tx, {
          accountScopeId: subscription.providerAccountScopeId,
          providerPaymentMethodId: subscription.providerPaymentMethodId,
          usage: "RECURRING",
          initialProviderPaymentId: subscription.initialProviderPaymentId,
          consentSource: "vault_subscription_resume",
          termsUrl: previousConsent.termsUrl,
          termsTextHash: previousConsent.termsTextHash,
          evidence: {
            resumedAt: resumedAt.toISOString(),
            previousConsentId: previousConsent.id,
            subscriptionId: subscription.id,
          },
          consentedAt: resumedAt,
          studioId: studio.id,
          clientId: subscription.clientId,
        })
      }
      await tx.vaultSubscriber.update({
        where: { id: subscription.id },
        data: {
          status: "active",
          cancelledAt: null,
          billingInProgress: false,
          nextBillingRetryAt: null,
          billingFailureMessage: null,
        },
      })
    })

    void resyncMembershipExpiringAutomationJobsForClient(studio.id, decoded.clientId).catch((automationError) => {
      console.error("Failed to resync membership-expiring automations:", automationError)
    })

    return NextResponse.json({
      success: true,
      message: "Subscription auto-renew has been resumed.",
    })
  } catch (error) {
    console.error("Error resuming subscription:", error)
    return NextResponse.json({ error: "Failed to resume subscription" }, { status: 500 })
  }
}

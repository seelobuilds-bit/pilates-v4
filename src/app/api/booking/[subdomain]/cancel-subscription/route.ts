import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { cancelClientBookingPlan } from "@/lib/client-booking-plans"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import { getStripeRequestOptions, getStripeRuntime } from "@/lib/stripe-payment-processor"
import { revokeRyftStoredPaymentConsentLineage } from "@/lib/ryft-consent-service"

// POST - Cancel a subscription
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const subscriptionId = typeof body?.subscriptionId === "string" ? body.subscriptionId : ""
    const bookingPlanId = typeof body?.bookingPlanId === "string" ? body.bookingPlanId : ""
    if (!subscriptionId && !bookingPlanId) {
      return NextResponse.json({ error: "Subscription ID required" }, { status: 400 })
    }

    // Get studio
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

    // Authenticate client
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    if (bookingPlanId) {
      const result = await cancelClientBookingPlan({
        planId: bookingPlanId,
        clientId: decoded.clientId,
        studioId: studio.id,
      })

      if (!result.ok) {
        if (result.code === "billing_in_progress") {
          return NextResponse.json(
            { error: result.message, accessUntil: result.accessUntil },
            { status: 409 }
          )
        }
        return NextResponse.json({ error: "Booking plan not found" }, { status: 404 })
      }

      if (result.alreadyCancelled) {
        return NextResponse.json({
          success: true,
          message: result.message,
          accessUntil: result.accessUntil,
        })
      }

      return NextResponse.json({
        success: true,
        message: result.message,
        accessUntil: result.accessUntil,
      })
    }

    // Get the subscription
    const subscription = await db.vaultSubscriber.findUnique({
      where: { id: subscriptionId },
      include: {
        plan: {
          select: {
            studioId: true,
            communityChat: {
              select: { id: true },
            },
          },
        }
      }
    })

    if (!subscription) {
      return NextResponse.json({ error: "Subscription not found" }, { status: 404 })
    }

    // Verify the subscription belongs to this client
    if (subscription.clientId !== decoded.clientId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 })
    }

    if (subscription.plan.studioId !== studio.id) {
      return NextResponse.json({ error: "Subscription does not belong to this studio" }, { status: 403 })
    }

    if (subscription.status === "cancelled") {
      return NextResponse.json({
        success: true,
        message: "Subscription is already scheduled to cancel at period end.",
        accessUntil: subscription.currentPeriodEnd,
      })
    }

    if (subscription.billingInProgress) {
      return NextResponse.json(
        { error: "A renewal is currently being reconciled. Please retry shortly." },
        { status: 409 }
      )
    }
    if (!["active", "past_due", "paused"].includes(subscription.status)) {
      return NextResponse.json(
        { error: "Only active, past-due, or paused subscriptions can be cancelled" },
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
        { cancel_at_period_end: true },
        getStripeRequestOptions(runtime)
      )
    }

    // Mark cancellation scheduled while preserving access until currentPeriodEnd.
    const cancelledAt = new Date()
    const cancellation = await db.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${subscriptionId} FOR UPDATE`
      )
      const current = await tx.vaultSubscriber.findUnique({
        where: { id: subscriptionId },
        include: { plan: { select: { studioId: true } } },
      })
      if (
        !current ||
        current.clientId !== decoded.clientId ||
        current.plan.studioId !== studio.id
      ) {
        return { kind: "NOT_FOUND" as const }
      }
      if (current.status === "cancelled") {
        return {
          kind: "ALREADY_CANCELLED" as const,
          accessUntil: current.currentPeriodEnd,
        }
      }
      if (current.billingInProgress) {
        return {
          kind: "BILLING_IN_PROGRESS" as const,
          accessUntil: current.currentPeriodEnd,
        }
      }
      if (!["active", "past_due", "paused"].includes(current.status)) {
        return {
          kind: "NOT_ACTIVE" as const,
          accessUntil: current.currentPeriodEnd,
        }
      }

      await tx.vaultSubscriber.update({
        where: { id: subscriptionId },
        data: {
          status: "cancelled",
          cancelledAt,
          billingInProgress: false,
          nextBillingRetryAt: null,
        },
      })
      if (
        current.paymentProvider === "RYFT" &&
        current.clientId &&
        current.providerAccountScopeId &&
        current.providerPaymentMethodId &&
        current.initialProviderPaymentId
      ) {
        const [plans, enrollments, subscribers] = await Promise.all([
          tx.clientBookingPlan.count({
            where: {
              clientId: current.clientId,
              kind: "MEMBERSHIP",
              paymentProvider: "RYFT",
              providerAccountScopeId: current.providerAccountScopeId,
              providerPaymentMethodId: current.providerPaymentMethodId,
              initialProviderPaymentId: current.initialProviderPaymentId,
              autoRenew: true,
            },
          }),
          tx.vaultEnrollment.count({
            where: {
              clientId: current.clientId,
              paymentProvider: "RYFT",
              providerAccountScopeId: current.providerAccountScopeId,
              providerPaymentMethodId: current.providerPaymentMethodId,
              initialProviderPaymentId: current.initialProviderPaymentId,
              subscriptionStatus: { in: ["active", "past_due", "paused"] },
            },
          }),
          tx.vaultSubscriber.count({
            where: {
              id: { not: current.id },
              clientId: current.clientId,
              paymentProvider: "RYFT",
              providerAccountScopeId: current.providerAccountScopeId,
              providerPaymentMethodId: current.providerPaymentMethodId,
              initialProviderPaymentId: current.initialProviderPaymentId,
              status: { not: "cancelled" },
            },
          }),
        ])
        if (plans + enrollments + subscribers === 0) {
          await revokeRyftStoredPaymentConsentLineage(tx, {
            accountScopeId: current.providerAccountScopeId,
            providerPaymentMethodId: current.providerPaymentMethodId,
            initialProviderPaymentId: current.initialProviderPaymentId,
            clientId: current.clientId,
            studioId: studio.id,
            usage: "RECURRING",
            revokedAt: cancelledAt,
          })
        }
      }
      return {
        kind: "CANCELLED" as const,
        accessUntil: current.currentPeriodEnd,
      }
    })

    if (cancellation.kind === "NOT_FOUND") {
      return NextResponse.json({ error: "Subscription not found" }, { status: 404 })
    }
    if (cancellation.kind === "BILLING_IN_PROGRESS") {
      return NextResponse.json(
        {
          error: "A renewal is currently being reconciled. Please retry shortly.",
          accessUntil: cancellation.accessUntil,
        },
        { status: 409 }
      )
    }
    if (cancellation.kind === "NOT_ACTIVE") {
      return NextResponse.json(
        { error: "Only active, past-due, or paused subscriptions can be cancelled" },
        { status: 400 }
      )
    }
    if (cancellation.kind === "ALREADY_CANCELLED") {
      return NextResponse.json({
        success: true,
        message: "Subscription is already scheduled to cancel at period end.",
        accessUntil: cancellation.accessUntil,
      })
    }

    void resyncMembershipExpiringAutomationJobsForClient(studio.id, decoded.clientId).catch((automationError) => {
      console.error("Failed to resync membership-expiring automations:", automationError)
    })

    return NextResponse.json({
      success: true,
      message: "Subscription will cancel at the end of your current billing period.",
      accessUntil: cancellation.accessUntil,
    })
  } catch (error) {
    console.error("Error cancelling subscription:", error)
    return NextResponse.json({ error: "Failed to cancel subscription" }, { status: 500 })
  }
}

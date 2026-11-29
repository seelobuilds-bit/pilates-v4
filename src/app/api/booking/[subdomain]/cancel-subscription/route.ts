import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { cancelClientBookingPlan } from "@/lib/client-booking-plans"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
} from "@/lib/stripe-payment-processor"
import {
  isStripeSubscriptionReference,
  isVaultProviderCancellationConfirmed,
  lockVaultProviderTransition,
  parseVaultPaymentReference,
} from "@/lib/vault-subscription-safety"
import {
  ProviderVaultSubscriptionTransitionError,
  transitionProviderNeutralVaultSubscription,
} from "@/lib/payments/provider-vault-subscription-transitions"
import { ProviderBookingPlanSubscriptionCancellationError, bookingPlanCancellationPublicMessage } from "@/lib/payments/provider-booking-plan-subscription-cancellation"

type ProviderBackedVaultSubscription = {
  id: string
  planId: string
  clientId: string | null
  stripeSubscriptionId: string
  stripeConnectedAccountId: string
  stripeProcessor: typeof STRIPE_PROCESSOR_PRIMARY | typeof STRIPE_PROCESSOR_BACKUP
  plan: { studioId: string }
}

async function scheduleProviderVaultCancellation(
  subscription: ProviderBackedVaultSubscription
) {
  const runtime = getStripeRuntime(
    subscription.stripeProcessor,
    subscription.stripeConnectedAccountId
  )
  if (
    runtime.processor !== subscription.stripeProcessor ||
    runtime.accountScopeId !== subscription.stripeConnectedAccountId
  ) {
    throw new Error("Stripe runtime does not match the Vault subscription's pinned scope")
  }

  const providerSubscription = await runtime.stripe.subscriptions.retrieve(
    subscription.stripeSubscriptionId,
    getStripeRequestOptions(runtime)
  )
  if (providerSubscription.id !== subscription.stripeSubscriptionId) {
    throw new Error("Stripe returned a different Vault subscription identity")
  }

  const metadata = providerSubscription.metadata || {}
  const expectedProcessorMetadata =
    runtime.processor === STRIPE_PROCESSOR_BACKUP ? "backup" : "primary"
  if (
    (metadata.vaultSubscriberId && metadata.vaultSubscriberId !== subscription.id) ||
    (metadata.planId && metadata.planId !== subscription.planId) ||
    (metadata.studioId && metadata.studioId !== subscription.plan.studioId) ||
    (metadata.clientId && metadata.clientId !== subscription.clientId) ||
    (metadata.type && metadata.type !== "vault_subscription") ||
    (metadata.currentStripeProcessor &&
      metadata.currentStripeProcessor !== expectedProcessorMetadata)
  ) {
    throw new Error("Stripe Vault subscription metadata does not match the local record")
  }

  if (isVaultProviderCancellationConfirmed(providerSubscription)) {
    return { alreadyScheduled: true as const }
  }

  const updated = await runtime.stripe.subscriptions.update(
    subscription.stripeSubscriptionId,
    { cancel_at_period_end: true },
    getStripeRequestOptions(runtime)
  )
  if (
    updated.id !== subscription.stripeSubscriptionId ||
    !isVaultProviderCancellationConfirmed(updated)
  ) {
    throw new Error("Stripe did not confirm Vault cancellation at period end")
  }

  return { alreadyScheduled: false as const }
}

// POST - Cancel a Vault subscription or a class booking plan.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const subscriptionId =
      typeof body?.subscriptionId === "string" ? body.subscriptionId.trim() : ""
    const bookingPlanId =
      typeof body?.bookingPlanId === "string" ? body.bookingPlanId.trim() : ""
    if (!subscriptionId && !bookingPlanId) {
      return NextResponse.json({ error: "Subscription ID required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true, subdomain: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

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
        return NextResponse.json({ error: "Booking plan not found" }, { status: 404 })
      }
      return NextResponse.json({
        success: true,
        message: result.message,
        accessUntil: result.accessUntil,
      })
    }

    const subscription = await db.vaultSubscriber.findFirst({
      where: {
        id: subscriptionId,
        clientId: decoded.clientId,
        plan: { studioId: studio.id },
      },
      include: {
        plan: { select: { studioId: true } },
        providerBillingAgreements: {
          orderBy: [{ version: "desc" }, { createdAt: "desc" }],
          take: 1,
          select: { id: true },
        },
      },
    })
    if (!subscription) {
      return NextResponse.json({ error: "Subscription not found" }, { status: 404 })
    }

    if (subscription.providerBillingAgreements.length > 0) {
      try {
        const cancellation = await transitionProviderNeutralVaultSubscription({
          action: "CANCEL",
          studioId: studio.id,
          clientId: decoded.clientId,
          vaultSubscriberId: subscription.id,
        })
        void resyncMembershipExpiringAutomationJobsForClient(
          studio.id,
          decoded.clientId
        ).catch((automationError) => {
          console.error("Failed to resync membership-expiring automations:", automationError)
        })
        return NextResponse.json({
          success: true,
          message: cancellation.alreadyApplied
            ? "Subscription cancellation is already scheduled."
            : "Subscription will cancel at the end of your current billing period.",
          accessUntil: cancellation.accessUntil,
        })
      } catch (error) {
        if (error instanceof ProviderVaultSubscriptionTransitionError) {
          const status =
            error.code === "VAULT_PROVIDER_SUBSCRIPTION_NOT_FOUND"
              ? 404
              : error.code === "VAULT_PROVIDER_SUBSCRIPTION_PERIOD_ENDED"
                ? 400
                : 409
          return NextResponse.json(
            { error: error.message, code: error.code },
            { status }
          )
        }
        console.error("Provider-neutral Vault cancellation failed:", error)
        return NextResponse.json(
          {
            error:
              "Provider cancellation could not be confirmed. No local cancellation success was recorded.",
            code: "VAULT_PROVIDER_ACTION_OUTCOME_UNKNOWN",
          },
          { status: 500 }
        )
      }
    }

    const providerReference = subscription.stripeSubscriptionId
    const paymentReferenceId = parseVaultPaymentReference(providerReference)
    const hasProviderSubscription = isStripeSubscriptionReference(providerReference)
    if (providerReference && !paymentReferenceId && !hasProviderSubscription) {
      return NextResponse.json(
        { error: "Subscription provider identity is invalid; cancellation was not changed" },
        { status: 409 }
      )
    }

    const cancellation = await db.$transaction(async (tx) => {
      if (hasProviderSubscription) {
        // Renewal takes this same advisory + row lock before touching Stripe.
        // Keeping provider confirmation and the local state transition inside
        // this critical section makes their order identical across retries.
        await lockVaultProviderTransition(tx, subscription.id)
      } else {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${subscription.id} FOR UPDATE`
        )
      }
      const current = await tx.vaultSubscriber.findFirst({
        where: {
          id: subscription.id,
          clientId: decoded.clientId,
          plan: { studioId: studio.id },
        },
        include: { plan: { select: { studioId: true } } },
      })
      if (!current) return { kind: "MISSING" as const }
      if (
        current.stripeSubscriptionId !== subscription.stripeSubscriptionId ||
        current.stripeConnectedAccountId !== subscription.stripeConnectedAccountId ||
        current.stripeProcessor !== subscription.stripeProcessor
      ) {
        return { kind: "IDENTITY_CHANGED" as const }
      }
      if (current.status === "refunded") {
        return { kind: "REFUNDED" as const }
      }

      const alreadyCancelled = current.status === "cancelled"
      if (hasProviderSubscription) {
        const currentProviderReference = current.stripeSubscriptionId
        const currentAccountScopeId = current.stripeConnectedAccountId
        const currentProcessor = current.stripeProcessor
        if (
          !isStripeSubscriptionReference(currentProviderReference) ||
          !currentAccountScopeId ||
          (currentProcessor !== STRIPE_PROCESSOR_PRIMARY &&
            currentProcessor !== STRIPE_PROCESSOR_BACKUP)
        ) {
          return { kind: "PROVIDER_SCOPE_UNAVAILABLE" as const }
        }

        // This re-read snapshot is protected by the shared transition lock.
        // Stripe confirmation is idempotent, so a failed commit can be retried
        // without changing the intended provider result a second time.
        await scheduleProviderVaultCancellation({
          id: current.id,
          planId: current.planId,
          clientId: current.clientId,
          stripeSubscriptionId: currentProviderReference as string,
          stripeConnectedAccountId: currentAccountScopeId,
          stripeProcessor: currentProcessor,
          plan: current.plan,
        })
      }

      const cancelled = await tx.vaultSubscriber.updateMany({
        where: {
          id: current.id,
          status: current.status,
          stripeSubscriptionId: current.stripeSubscriptionId,
          stripeConnectedAccountId: current.stripeConnectedAccountId,
          stripeProcessor: current.stripeProcessor,
        },
        data: {
          status: "cancelled",
          cancelledAt: current.cancelledAt || new Date(),
        },
      })
      if (cancelled.count !== 1) {
        return { kind: "IDENTITY_CHANGED" as const }
      }
      return {
        kind: "CANCELLED" as const,
        alreadyCancelled,
        accessUntil: current.currentPeriodEnd,
      }
    }, { maxWait: 10_000, timeout: 30_000 })

    if (cancellation.kind === "MISSING") {
      return NextResponse.json({ error: "Subscription not found" }, { status: 404 })
    }
    if (cancellation.kind === "IDENTITY_CHANGED") {
      return NextResponse.json(
        { error: "Subscription provider identity changed; please retry cancellation" },
        { status: 409 }
      )
    }
    if (cancellation.kind === "REFUNDED") {
      return NextResponse.json(
        { error: "This subscription has already been revoked after a refund" },
        { status: 409 }
      )
    }
    if (cancellation.kind === "PROVIDER_SCOPE_UNAVAILABLE") {
      return NextResponse.json(
        {
          error:
            "The exact Stripe account for this subscription is unavailable; cancellation was not changed",
        },
        { status: 409 }
      )
    }

    void resyncMembershipExpiringAutomationJobsForClient(
      studio.id,
      decoded.clientId
    ).catch((automationError) => {
      console.error("Failed to resync membership-expiring automations:", automationError)
    })

    return NextResponse.json({
      success: true,
      message: cancellation.alreadyCancelled
        ? "Subscription cancellation is already scheduled."
        : "Subscription will cancel at the end of your current billing period.",
      accessUntil: cancellation.accessUntil,
    })
  } catch (error) {
    if (error instanceof ProviderBookingPlanSubscriptionCancellationError) {
      return NextResponse.json(
        {
          error: bookingPlanCancellationPublicMessage(error, "member"),
          code: error.code,
          manualReviewRequired:
            error.code !== "PROVIDER_BOOKING_PLAN_NOT_FOUND",
        },
        {
          status:
            error.code === "PROVIDER_BOOKING_PLAN_NOT_FOUND" ? 404 : 409,
        }
      )
    }
    console.error("Error cancelling subscription:", error)
    return NextResponse.json(
      {
        error:
          "Cancellation could not be confirmed with the payment provider. No local cancellation success was recorded.",
        manualReviewRequired: true,
      },
      { status: 500 }
    )
  }
}

import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientToken } from "@/lib/client-auth"
import { resyncMembershipExpiringAutomationJobsForClient } from "@/lib/automation-jobs"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
} from "@/lib/stripe-payment-processor"
import {
  isStripeSubscriptionReference,
  lockVaultProviderTransition,
  parseVaultPaymentReference,
} from "@/lib/vault-subscription-safety"
import {
  ProviderVaultSubscriptionTransitionError,
  transitionProviderNeutralVaultSubscription,
} from "@/lib/payments/provider-vault-subscription-transitions"

function stripeObjectId(value: { id: string } | string | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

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

    if (subscription.clientId !== decoded.clientId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 })
    }

    if (subscription.plan.studioId !== studio.id) {
      return NextResponse.json({ error: "Subscription does not belong to this studio" }, { status: 403 })
    }

    if (subscription.providerBillingAgreements.length > 0) {
      try {
        const resumed = await transitionProviderNeutralVaultSubscription({
          action: "RESUME",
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
          message: resumed.alreadyApplied
            ? "Subscription is already active."
            : "Subscription auto-renew has been resumed.",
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
        console.error("Provider-neutral Vault resume failed:", error)
        return NextResponse.json(
          {
            error:
              "Provider resumption could not be confirmed. No local resumption success was recorded.",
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
        { error: "Subscription provider identity is invalid; renewal was not changed" },
        { status: 409 }
      )
    }

    // Provider-backed rows must enter the shared transition lock even when the
    // initial local snapshot says active. A concurrent cancellation may still
    // be changing Stripe and must be ordered before this resume request.
    if (subscription.status === "active" && !hasProviderSubscription) {
      return NextResponse.json({
        success: true,
        message: "Subscription is already active.",
      })
    }

    if (subscription.status !== "cancelled" && subscription.status !== "active") {
      return NextResponse.json({ error: "Only cancelled subscriptions can be resumed" }, { status: 400 })
    }

    if (
      subscription.status === "cancelled" &&
      new Date(subscription.currentPeriodEnd) <= new Date()
    ) {
      return NextResponse.json(
        { error: "Subscription period already ended. Please purchase a new subscription." },
        { status: 400 }
      )
    }

    let localPaymentAccessResumed = false
    if (paymentReferenceId) {
      const payment = await db.payment.findFirst({
        where: {
          id: paymentReferenceId,
          studioId: studio.id,
          clientId: decoded.clientId,
        },
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          stripePaymentIntentId: true,
          stripeChargeId: true,
          stripeConnectedAccountId: true,
          stripeProcessor: true,
        },
      })
      if (
        !payment ||
        payment.status !== "SUCCEEDED" ||
        !Number.isSafeInteger(payment.amount) ||
        payment.amount <= 0 ||
        !payment.stripePaymentIntentId ||
        !payment.stripeChargeId ||
        !payment.stripeConnectedAccountId ||
        payment.stripeConnectedAccountId !== subscription.stripeConnectedAccountId ||
        payment.stripeProcessor !== subscription.stripeProcessor ||
        (payment.stripeProcessor !== STRIPE_PROCESSOR_PRIMARY &&
          payment.stripeProcessor !== STRIPE_PROCESSOR_BACKUP)
      ) {
        return NextResponse.json(
          { error: "The payment backing this Vault access could not be verified" },
          { status: 409 }
        )
      }

      const runtime = getStripeRuntime(
        payment.stripeProcessor,
        payment.stripeConnectedAccountId
      )
      if (
        runtime.processor !== payment.stripeProcessor ||
        runtime.accountScopeId !== payment.stripeConnectedAccountId
      ) {
        return NextResponse.json(
          { error: "The payment provider scope for this Vault access changed" },
          { status: 409 }
        )
      }

      const paymentIntent = await runtime.stripe.paymentIntents.retrieve(
        payment.stripePaymentIntentId,
        getStripeRequestOptions(runtime)
      )
      const latestChargeId = stripeObjectId(paymentIntent.latest_charge)
      const expectedProcessorMetadata =
        runtime.processor === STRIPE_PROCESSOR_BACKUP ? "backup" : "primary"
      if (
        paymentIntent.id !== payment.stripePaymentIntentId ||
        paymentIntent.status !== "succeeded" ||
        paymentIntent.amount !== payment.amount ||
        paymentIntent.amount_received !== payment.amount ||
        normalizeCurrencyCode(paymentIntent.currency) !==
          normalizeCurrencyCode(payment.currency) ||
        latestChargeId !== payment.stripeChargeId ||
        paymentIntent.metadata?.type !== "vault_subscription" ||
        paymentIntent.metadata?.studioId !== studio.id ||
        paymentIntent.metadata?.clientId !== decoded.clientId ||
        paymentIntent.metadata?.planId !== subscription.planId ||
        paymentIntent.metadata?.interval !== subscription.interval ||
        paymentIntent.metadata?.currentStripeProcessor !== expectedProcessorMetadata
      ) {
        return NextResponse.json(
          { error: "Stripe payment details do not match this Vault access" },
          { status: 409 }
        )
      }

      const localResume = await db.$transaction(async (tx) => {
        // Refund reservation and reconciliation take this same Payment lock.
        // Payment -> VaultSubscriber is the shared order, so a committed or
        // in-flight refund becomes visible before access can be restored.
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
        )
        const lockedPayment = await tx.payment.findFirst({
          where: {
            id: payment.id,
            studioId: studio.id,
            clientId: decoded.clientId,
          },
          select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            stripePaymentIntentId: true,
            stripeChargeId: true,
            stripeConnectedAccountId: true,
            stripeProcessor: true,
            refunds: {
              where: { status: { notIn: ["FAILED", "CANCELED"] } },
              orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
              take: 1,
              select: { id: true, status: true },
            },
          },
        })
        if (!lockedPayment) return { kind: "PAYMENT_MISSING" as const }
        if (
          lockedPayment.amount !== paymentIntent.amount ||
          normalizeCurrencyCode(lockedPayment.currency) !==
            normalizeCurrencyCode(paymentIntent.currency) ||
          lockedPayment.stripePaymentIntentId !== paymentIntent.id ||
          lockedPayment.stripeChargeId !== latestChargeId ||
          lockedPayment.stripeConnectedAccountId !== runtime.accountScopeId ||
          lockedPayment.stripeProcessor !== runtime.processor
        ) {
          return { kind: "PAYMENT_CHANGED" as const }
        }
        if (
          lockedPayment.status === "REFUNDED" ||
          lockedPayment.status === "PARTIALLY_REFUNDED" ||
          lockedPayment.refunds.length > 0
        ) {
          return { kind: "PAYMENT_REFUND_CONFLICT" as const }
        }
        if (lockedPayment.status !== "SUCCEEDED") {
          return { kind: "PAYMENT_CHANGED" as const }
        }

        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${subscription.id} FOR UPDATE`
        )
        const current = await tx.vaultSubscriber.findFirst({
          where: {
            id: subscription.id,
            clientId: decoded.clientId,
            plan: { studioId: studio.id },
          },
        })
        if (!current) return { kind: "SUBSCRIPTION_MISSING" as const }
        if (
          current.stripeSubscriptionId !== providerReference ||
          current.stripeConnectedAccountId !== runtime.accountScopeId ||
          current.stripeProcessor !== runtime.processor ||
          current.planId !== subscription.planId ||
          current.interval !== subscription.interval
        ) {
          return { kind: "SUBSCRIPTION_CHANGED" as const }
        }
        if (current.status === "refunded") {
          return { kind: "PAYMENT_REFUND_CONFLICT" as const }
        }
        if (
          current.status !== "cancelled" ||
          current.currentPeriodEnd <= new Date()
        ) {
          return { kind: "SUBSCRIPTION_CHANGED" as const }
        }

        const resumed = await tx.vaultSubscriber.updateMany({
          where: {
            id: current.id,
            status: "cancelled",
            currentPeriodEnd: { gt: new Date() },
            stripeSubscriptionId: providerReference,
            stripeConnectedAccountId: runtime.accountScopeId,
            stripeProcessor: runtime.processor,
          },
          data: {
            status: "active",
            cancelledAt: null,
          },
        })
        return resumed.count === 1
          ? { kind: "RESUMED" as const }
          : { kind: "SUBSCRIPTION_CHANGED" as const }
      }, { maxWait: 10_000, timeout: 30_000 })

      if (localResume.kind === "PAYMENT_REFUND_CONFLICT") {
        return NextResponse.json(
          { error: "This subscription payment is being refunded or has already been refunded" },
          { status: 409 }
        )
      }
      if (localResume.kind !== "RESUMED") {
        return NextResponse.json(
          { error: "Payment or subscription state changed; renewal was not applied" },
          { status: 409 }
        )
      }
      localPaymentAccessResumed = true
    }

    let providerSubscriptionResumed = false
    let providerSubscriptionWasAlreadyActive = false
    if (hasProviderSubscription) {
      const providerResume = await db.$transaction(async (tx) => {
        // Cancellation takes this same advisory + row lock. The provider call
        // and local write therefore share one total order across both routes.
        await lockVaultProviderTransition(tx, subscription.id)
        const current = await tx.vaultSubscriber.findFirst({
          where: {
            id: subscription.id,
            clientId: decoded.clientId,
            plan: { studioId: studio.id },
          },
          include: { plan: { select: { studioId: true } } },
        })
        if (!current) return { kind: "SUBSCRIPTION_MISSING" as const }
        if (
          current.stripeSubscriptionId !== providerReference ||
          current.stripeConnectedAccountId !== subscription.stripeConnectedAccountId ||
          current.stripeProcessor !== subscription.stripeProcessor ||
          current.planId !== subscription.planId ||
          current.interval !== subscription.interval
        ) {
          return { kind: "SUBSCRIPTION_CHANGED" as const }
        }
        if (current.status === "refunded") {
          return { kind: "SUBSCRIPTION_REFUNDED" as const }
        }
        if (current.status !== "active" && current.status !== "cancelled") {
          return { kind: "SUBSCRIPTION_CHANGED" as const }
        }
        if (current.status === "cancelled" && current.currentPeriodEnd <= new Date()) {
          return { kind: "PERIOD_ENDED" as const }
        }

        const currentProviderReference = current.stripeSubscriptionId
        const currentAccountScopeId = current.stripeConnectedAccountId
        const currentProcessor = current.stripeProcessor
        if (currentProcessor === STRIPE_PROCESSOR_BACKUP) {
          return { kind: "PLATFORM_ACCOUNT_READ_ONLY" as const }
        }
        if (
          !isStripeSubscriptionReference(currentProviderReference) ||
          !currentAccountScopeId ||
          currentProcessor !== STRIPE_PROCESSOR_PRIMARY
        ) {
          return { kind: "PROVIDER_SCOPE_UNAVAILABLE" as const }
        }

        const runtime = getStripeRuntime(currentProcessor, currentAccountScopeId)
        if (
          runtime.processor !== currentProcessor ||
          runtime.accountScopeId !== currentAccountScopeId
        ) {
          return { kind: "PROVIDER_SCOPE_UNAVAILABLE" as const }
        }
        const providerSubscription = await runtime.stripe.subscriptions.retrieve(
          currentProviderReference as string,
          getStripeRequestOptions(runtime)
        )
        const metadata = providerSubscription.metadata || {}
        const expectedProcessorMetadata = "primary"
        if (
          providerSubscription.id !== currentProviderReference ||
          (metadata.vaultSubscriberId && metadata.vaultSubscriberId !== current.id) ||
          (metadata.planId && metadata.planId !== current.planId) ||
          (metadata.studioId && metadata.studioId !== current.plan.studioId) ||
          (metadata.clientId && metadata.clientId !== current.clientId) ||
          (metadata.type && metadata.type !== "vault_subscription") ||
          (metadata.currentStripeProcessor &&
            metadata.currentStripeProcessor !== expectedProcessorMetadata)
        ) {
          return { kind: "PROVIDER_IDENTITY_CHANGED" as const }
        }
        if (
          providerSubscription.status === "canceled" ||
          providerSubscription.status === "incomplete_expired" ||
          Boolean(providerSubscription.canceled_at)
        ) {
          return { kind: "PROVIDER_NOT_RESUMABLE" as const }
        }

        if (providerSubscription.cancel_at_period_end) {
          const updated = await runtime.stripe.subscriptions.update(
            currentProviderReference as string,
            { cancel_at_period_end: false },
            getStripeRequestOptions(runtime)
          )
          if (
            updated.id !== currentProviderReference ||
            updated.cancel_at_period_end ||
            updated.status === "canceled" ||
            updated.status === "incomplete_expired" ||
            Boolean(updated.canceled_at)
          ) {
            return { kind: "PROVIDER_NOT_CONFIRMED" as const }
          }
        }

        const resumed = await tx.vaultSubscriber.updateMany({
          where: {
            id: current.id,
            status: current.status,
            stripeSubscriptionId: currentProviderReference,
            stripeConnectedAccountId: currentAccountScopeId,
            stripeProcessor: currentProcessor,
          },
          data: {
            status: "active",
            cancelledAt: null,
          },
        })
        if (resumed.count !== 1) {
          return { kind: "SUBSCRIPTION_CHANGED" as const }
        }
        return current.status === "active"
          ? { kind: "ALREADY_ACTIVE" as const }
          : { kind: "RESUMED" as const }
      }, { maxWait: 10_000, timeout: 30_000 })

      if (providerResume.kind === "SUBSCRIPTION_MISSING") {
        return NextResponse.json({ error: "Subscription not found" }, { status: 404 })
      }
      if (providerResume.kind === "PERIOD_ENDED") {
        return NextResponse.json(
          { error: "Subscription period already ended. Please purchase a new subscription." },
          { status: 400 }
        )
      }
      if (providerResume.kind === "SUBSCRIPTION_REFUNDED") {
        return NextResponse.json(
          { error: "This subscription has already been revoked after a refund" },
          { status: 409 }
        )
      }
      if (providerResume.kind === "PROVIDER_SCOPE_UNAVAILABLE") {
        return NextResponse.json(
          { error: "The exact Stripe account for this subscription is unavailable" },
          { status: 409 }
        )
      }
      if (providerResume.kind === "PLATFORM_ACCOUNT_READ_ONLY") {
        return NextResponse.json(
          {
            error:
              "This historical platform payment account is read-only. The studio must move renewal to a studio-owned account.",
          },
          { status: 409 }
        )
      }
      if (
        providerResume.kind === "PROVIDER_IDENTITY_CHANGED" ||
        providerResume.kind === "PROVIDER_NOT_RESUMABLE" ||
        providerResume.kind === "PROVIDER_NOT_CONFIRMED"
      ) {
        return NextResponse.json(
          { error: "Stripe no longer permits this subscription to resume" },
          { status: 409 }
        )
      }
      if (
        providerResume.kind !== "RESUMED" &&
        providerResume.kind !== "ALREADY_ACTIVE"
      ) {
        return NextResponse.json(
          { error: "Subscription state changed; renewal was not applied" },
          { status: 409 }
        )
      }
      providerSubscriptionResumed = true
      providerSubscriptionWasAlreadyActive = providerResume.kind === "ALREADY_ACTIVE"
    }

    if (!localPaymentAccessResumed && !providerSubscriptionResumed) {
      // A full-refund reconciler changes status to `refunded`. The conditional
      // write prevents a stale provider/free-plan resume from overwriting it.
      const resumed = await db.vaultSubscriber.updateMany({
        where: {
          id: subscription.id,
          status: "cancelled",
          currentPeriodEnd: { gt: new Date() },
          stripeSubscriptionId: subscription.stripeSubscriptionId,
          stripeConnectedAccountId: subscription.stripeConnectedAccountId,
          stripeProcessor: subscription.stripeProcessor,
        },
        data: {
          status: "active",
          cancelledAt: null,
        },
      })
      if (resumed.count !== 1) {
        return NextResponse.json(
          { error: "Subscription state changed; renewal was not applied" },
          { status: 409 }
        )
      }
    }

    void resyncMembershipExpiringAutomationJobsForClient(studio.id, decoded.clientId).catch((automationError) => {
      console.error("Failed to resync membership-expiring automations:", automationError)
    })

    return NextResponse.json({
      success: true,
      message: providerSubscriptionWasAlreadyActive
        ? "Subscription is already active."
        : "Subscription auto-renew has been resumed.",
    })
  } catch (error) {
    console.error("Error resuming subscription:", error)
    return NextResponse.json({ error: "Failed to resume subscription" }, { status: 500 })
  }
}

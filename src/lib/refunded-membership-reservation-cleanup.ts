import { randomUUID } from "node:crypto"
import Stripe from "stripe"
import { Prisma } from "@prisma/client"
import { db } from "./db"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  STRIPE_PROCESSOR_BACKUP,
  STRIPE_PROCESSOR_PRIMARY,
  type StripeProcessor,
} from "./stripe-payment-processor"

const ACTIVE_RESERVATION_BOOKING_STATUSES = ["PENDING", "CONFIRMED"] as const
const PROVIDER_CANCELLATION_CLAIM_TTL_MS = 2 * 60 * 1000
const TERMINAL_PROVIDER_CANCELLATION_STATUSES = new Set([
  "CANCELLED",
  "ALREADY_CANCELLED",
])

type JsonRecord = Record<string, unknown>

type ProviderCancellationClaim = {
  attemptId: string
  paymentId: string
  planId: string
  stripeSubscriptionId: string
  stripeProcessor: StripeProcessor
  stripeAccountScopeId: string | null
}

export type RefundedProviderSubscriptionCancellationResult = {
  planId: string
  stripeSubscriptionId: string
  status:
    | "CANCELLED"
    | "ALREADY_CANCELLED"
    | "NOT_FOUND"
    | "ALREADY_RECORDED"
    | "IN_PROGRESS"
    | "FAILED"
  error?: string
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function readFullRefundRevocation(metadata: unknown, paymentId: string) {
  const marker = asRecord(asRecord(metadata)?.fullRefundEntitlementRevoked)
  return marker?.paymentId === paymentId ? marker : null
}

function stripeErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 500)
}

function isMissingStripeResource(error: unknown) {
  return (
    error instanceof Stripe.errors.StripeInvalidRequestError &&
    error.code === "resource_missing"
  )
}

async function claimProviderSubscriptionCancellation(input: {
  paymentId: string
  planId: string
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${input.planId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findUnique({
      where: { id: input.planId },
      select: {
        id: true,
        status: true,
        autoRenew: true,
        nextChargeAt: true,
        stripeSubscriptionId: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        metadata: true,
      },
    })
    if (
      !plan ||
      plan.status !== "cancelled" ||
      plan.autoRenew !== false ||
      plan.nextChargeAt !== null
    ) {
      return { kind: "NOT_ELIGIBLE" as const }
    }

    const metadata = asRecord(plan.metadata) || {}
    const marker = readFullRefundRevocation(metadata, input.paymentId)
    if (!marker) return { kind: "NOT_ELIGIBLE" as const }

    const stripeSubscriptionId =
      typeof marker.stripeSubscriptionId === "string"
        ? marker.stripeSubscriptionId.trim()
        : ""
    const stripeProcessor = marker.stripeProcessor
    const stripeAccountScopeId =
      typeof marker.stripeAccountScopeId === "string"
        ? marker.stripeAccountScopeId
        : null
    const cancellation = asRecord(marker.providerSubscriptionCancellation) || {}
    if (
      !stripeSubscriptionId.startsWith("sub_") ||
      stripeSubscriptionId !== plan.stripeSubscriptionId ||
      stripeProcessor !== plan.stripeProcessor ||
      stripeAccountScopeId !== plan.stripeConnectedAccountId ||
      (stripeProcessor !== STRIPE_PROCESSOR_PRIMARY &&
        stripeProcessor !== STRIPE_PROCESSOR_BACKUP) ||
      !stripeAccountScopeId
    ) {
      const error =
        "Refunded plan subscription identity no longer matches its pinned Stripe processor/account scope"
      const failedAt = new Date().toISOString()
      await tx.clientBookingPlan.update({
        where: { id: plan.id },
        data: {
          metadata: {
            ...metadata,
            fullRefundEntitlementRevoked: {
              ...marker,
              providerSubscriptionCancellation: {
                ...cancellation,
                status: "FAILED",
                failedAt,
                lastAttemptAt: failedAt,
                lastError: error,
              },
            },
          },
        },
      })
      return {
        kind: "INVALID_SCOPE" as const,
        stripeSubscriptionId: stripeSubscriptionId || plan.stripeSubscriptionId || "unknown",
        error,
      }
    }

    const status =
      typeof cancellation.status === "string" ? cancellation.status : "PENDING"
    if (TERMINAL_PROVIDER_CANCELLATION_STATUSES.has(status)) {
      return { kind: "ALREADY_RECORDED" as const, stripeSubscriptionId }
    }

    const lastAttemptAt =
      typeof cancellation.lastAttemptAt === "string"
        ? new Date(cancellation.lastAttemptAt)
        : null
    if (
      status === "CANCELLING" &&
      lastAttemptAt &&
      !Number.isNaN(lastAttemptAt.getTime()) &&
      Date.now() - lastAttemptAt.getTime() < PROVIDER_CANCELLATION_CLAIM_TTL_MS
    ) {
      return { kind: "IN_PROGRESS" as const, stripeSubscriptionId }
    }

    const attemptId = randomUUID()
    const attemptCount =
      Number.isSafeInteger(Number(cancellation.attemptCount)) &&
      Number(cancellation.attemptCount) >= 0
        ? Number(cancellation.attemptCount) + 1
        : 1
    const lastAttemptIso = new Date().toISOString()
    await tx.clientBookingPlan.update({
      where: { id: plan.id },
      data: {
        metadata: {
          ...metadata,
          fullRefundEntitlementRevoked: {
            ...marker,
            providerSubscriptionCancellation: {
              ...cancellation,
              status: "CANCELLING",
              attemptId,
              attemptCount,
              lastAttemptAt: lastAttemptIso,
              lastError: null,
            },
          },
        },
      },
    })

    return {
      kind: "CLAIMED" as const,
      claim: {
        attemptId,
        paymentId: input.paymentId,
        planId: plan.id,
        stripeSubscriptionId,
        stripeProcessor,
        stripeAccountScopeId,
      } satisfies ProviderCancellationClaim,
    }
  })
}

async function recordProviderSubscriptionCancellation(
  claim: ProviderCancellationClaim,
  result: RefundedProviderSubscriptionCancellationResult
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${claim.planId} FOR UPDATE`
    )
    const plan = await tx.clientBookingPlan.findUnique({
      where: { id: claim.planId },
      select: { metadata: true },
    })
    const metadata = asRecord(plan?.metadata)
    const marker = readFullRefundRevocation(metadata, claim.paymentId)
    const cancellation = asRecord(marker?.providerSubscriptionCancellation)
    if (!metadata || !marker || cancellation?.attemptId !== claim.attemptId) {
      return false
    }

    const nowIso = new Date().toISOString()
    await tx.clientBookingPlan.update({
      where: { id: claim.planId },
      data: {
        metadata: {
          ...metadata,
          fullRefundEntitlementRevoked: {
            ...marker,
            providerSubscriptionCancellation: {
              ...cancellation,
              status: result.status,
              completedAt: result.status === "FAILED" ? null : nowIso,
              failedAt: result.status === "FAILED" ? nowIso : null,
              lastError: result.error || null,
            },
          },
        },
      },
    })
    return true
  })
}

async function cancelClaimedProviderSubscription(
  claim: ProviderCancellationClaim
): Promise<RefundedProviderSubscriptionCancellationResult> {
  try {
    // Use only the immutable processor/account snapshot persisted when the
    // refund stopped the plan. Never fall back to the studio's current route.
    const runtime = getStripeRuntime(
      claim.stripeProcessor,
      claim.stripeAccountScopeId
    )
    if (
      runtime.processor !== claim.stripeProcessor ||
      runtime.accountScopeId !== claim.stripeAccountScopeId
    ) {
      throw new Error("Stripe runtime does not match the refunded plan's pinned account scope")
    }

    const subscription = await runtime.stripe.subscriptions.retrieve(
      claim.stripeSubscriptionId,
      getStripeRequestOptions(runtime)
    )
    if (subscription.id !== claim.stripeSubscriptionId) {
      throw new Error("Stripe returned a different subscription identity")
    }
    if (
      subscription.status === "canceled" ||
      subscription.status === "incomplete_expired"
    ) {
      return {
        planId: claim.planId,
        stripeSubscriptionId: claim.stripeSubscriptionId,
        status: "ALREADY_CANCELLED",
      }
    }

    const cancelled = await runtime.stripe.subscriptions.cancel(
      claim.stripeSubscriptionId,
      { invoice_now: false, prorate: false },
      getStripeRequestOptions(runtime)
    )
    if (cancelled.id !== claim.stripeSubscriptionId || cancelled.status !== "canceled") {
      throw new Error("Stripe did not confirm subscription cancellation")
    }
    return {
      planId: claim.planId,
      stripeSubscriptionId: claim.stripeSubscriptionId,
      status: "CANCELLED",
    }
  } catch (error) {
    if (isMissingStripeResource(error)) {
      return {
        planId: claim.planId,
        stripeSubscriptionId: claim.stripeSubscriptionId,
        status: "FAILED",
        error:
          "Subscription was not found in its pinned Stripe account; provider cancellation requires manual review.",
      }
    }
    return {
      planId: claim.planId,
      stripeSubscriptionId: claim.stripeSubscriptionId,
      status: "FAILED",
      error: stripeErrorMessage(error),
    }
  }
}

/**
 * Stop provider subscriptions for plans revoked by a full refund. Every Stripe
 * call happens after the refund transaction has committed. The local claim and
 * retrieve-before-cancel flow make webhook/API replays safe and retryable.
 */
export async function cancelProviderSubscriptionsForFullyRefundedPayment(
  paymentId: string
) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    select: { status: true },
  })
  if (payment?.status !== "REFUNDED") {
    return {
      ignored: true as const,
      results: [] as RefundedProviderSubscriptionCancellationResult[],
    }
  }

  const plans = await db.clientBookingPlan.findMany({
    where: {
      kind: { in: ["MEMBERSHIP", "PACK"] },
      status: "cancelled",
      autoRenew: false,
      nextChargeAt: null,
      stripeSubscriptionId: { not: null },
      creditGrants: { some: { paymentId } },
    },
    orderBy: { id: "asc" },
    select: { id: true },
  })

  const results: RefundedProviderSubscriptionCancellationResult[] = []
  for (const plan of plans) {
    const claimed = await claimProviderSubscriptionCancellation({
      paymentId,
      planId: plan.id,
    })
    if (claimed.kind === "NOT_ELIGIBLE") continue
    if (claimed.kind === "INVALID_SCOPE") {
      results.push({
        planId: plan.id,
        stripeSubscriptionId: claimed.stripeSubscriptionId,
        status: "FAILED",
        error: claimed.error,
      })
      continue
    }
    if (claimed.kind === "ALREADY_RECORDED") {
      results.push({
        planId: plan.id,
        stripeSubscriptionId: claimed.stripeSubscriptionId,
        status: "ALREADY_RECORDED",
      })
      continue
    }
    if (claimed.kind === "IN_PROGRESS") {
      results.push({
        planId: plan.id,
        stripeSubscriptionId: claimed.stripeSubscriptionId,
        status: "IN_PROGRESS",
      })
      continue
    }

    const result = await cancelClaimedProviderSubscription(claimed.claim)
    await recordProviderSubscriptionCancellation(claimed.claim, result)
    results.push(result)
  }

  return { ignored: false as const, results }
}

/**
 * Cancel only unpaid next-cycle membership reservations after the transaction
 * that fully refunded and stopped their plan has committed. This deliberately
 * starts a fresh Booking-first transaction instead of taking Booking locks
 * while the refund transaction holds Payment/Grant/Plan locks.
 */
export async function cancelUnpaidFutureMembershipReservationsForRefundedPayment(
  paymentId: string
) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    select: { status: true },
  })
  if (payment?.status !== "REFUNDED") {
    return { ignored: true as const, cancelledBookingIds: [] as string[] }
  }

  const plans = await db.clientBookingPlan.findMany({
    where: {
      kind: "MEMBERSHIP",
      status: "cancelled",
      autoRenew: false,
      nextChargeAt: null,
      creditGrants: {
        some: {
          paymentId,
          kind: "MEMBERSHIP",
        },
      },
    },
    orderBy: { id: "asc" },
    select: {
      id: true,
      studioId: true,
      clientId: true,
    },
  })

  const cancelledBookingIds: string[] = []
  for (const plan of plans) {
    const cleanupStartedAt = new Date()
    const cancelledForPlan = await db.$transaction(async (tx) => {
      const reservationRows = await tx.clientCreditLedger.findMany({
        where: {
          studioId: plan.studioId,
          clientId: plan.clientId,
          clientBookingPlanId: plan.id,
          reason: "membership_future_booking",
          bookingId: { not: null },
          booking: {
            status: { in: [...ACTIVE_RESERVATION_BOOKING_STATUSES] },
            classSession: { startTime: { gte: cleanupStartedAt } },
          },
        },
        select: { bookingId: true },
      })
      const bookingIds = Array.from(
        new Set(
          reservationRows
            .map((row) => row.bookingId)
            .filter((id): id is string => Boolean(id))
        )
      ).sort()
      if (bookingIds.length === 0) return []

      for (const bookingId of bookingIds) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`
        )
      }

      // Re-check the committed refund and stopped plan after acquiring the
      // booking locks. A concurrent renewal/reservation either completes first
      // and becomes visible here, or observes these cancellations afterward.
      const [currentPayment, currentPlan] = await Promise.all([
        tx.payment.findUnique({
          where: { id: paymentId },
          select: { status: true },
        }),
        tx.clientBookingPlan.findFirst({
          where: {
            id: plan.id,
            studioId: plan.studioId,
            clientId: plan.clientId,
            kind: "MEMBERSHIP",
            status: "cancelled",
            autoRenew: false,
            nextChargeAt: null,
            creditGrants: { some: { paymentId, kind: "MEMBERSHIP" } },
          },
          select: { id: true },
        }),
      ])
      if (currentPayment?.status !== "REFUNDED" || !currentPlan) return []

      const cancelledIds: string[] = []
      for (const bookingId of bookingIds) {
        // A reservation already settled into an exact debit is a funded
        // booking, not an unpaid promise for the next interval. Preserve it.
        const settledDebit = await tx.clientCreditLedger.findFirst({
          where: {
            studioId: plan.studioId,
            clientId: plan.clientId,
            clientBookingPlanId: plan.id,
            bookingId,
            reason: "membership_future_booking_settled",
            delta: { lt: 0 },
          },
          select: { id: true },
        })
        if (settledDebit) continue

        const cancelledAt = new Date()
        const cancelled = await tx.booking.updateMany({
          where: {
            id: bookingId,
            studioId: plan.studioId,
            clientId: plan.clientId,
            status: { in: [...ACTIVE_RESERVATION_BOOKING_STATUSES] },
          },
          data: {
            status: "CANCELLED",
            cancelledAt,
            cancellationReason:
              "Membership payment was fully refunded; unpaid future membership booking released.",
          },
        })
        if (cancelled.count !== 1) continue

        await tx.clientCreditLedger.create({
          data: {
            studioId: plan.studioId,
            clientId: plan.clientId,
            delta: 0,
            balanceAfter: 0,
            reason: "membership_future_booking_voided",
            source: "payment_full_refund_future_reservation_cleanup",
            bookingId,
            clientBookingPlanId: plan.id,
            metadata: {
              refundedPaymentId: paymentId,
              cleanupStartedAt: cleanupStartedAt.toISOString(),
            },
          },
        })
        cancelledIds.push(bookingId)
      }
      return cancelledIds
    })
    cancelledBookingIds.push(...cancelledForPlan)
  }

  if (cancelledBookingIds.length > 0) {
    void import("./automation-jobs")
      .then(({ scheduleAutomationJobsForBookingCancelled }) =>
        Promise.all(
          cancelledBookingIds.map((bookingId) =>
            scheduleAutomationJobsForBookingCancelled(bookingId)
          )
        )
      )
      .catch((error) => {
        console.error(
          "[BOOKING] Failed to schedule refunded-membership cancellation automations:",
          error
        )
      })
  }

  return { ignored: false as const, cancelledBookingIds }
}

/**
 * Complete the provider and booking side effects that deliberately cannot run
 * while the Payment/Grant/Plan refund transaction is open.
 */
export async function finalizeFullyRefundedMembershipLifecycleForPayment(
  paymentId: string
) {
  let providerCleanup:
    | Awaited<ReturnType<typeof cancelProviderSubscriptionsForFullyRefundedPayment>>
    | null = null
  let providerCleanupError: unknown = null
  try {
    providerCleanup = await cancelProviderSubscriptionsForFullyRefundedPayment(paymentId)
  } catch (error) {
    providerCleanupError = error
  }

  // Reservation cleanup must still run if Stripe is temporarily unavailable.
  const reservationCleanup =
    await cancelUnpaidFutureMembershipReservationsForRefundedPayment(paymentId)

  if (providerCleanupError) throw providerCleanupError
  const unresolved =
    providerCleanup?.results.filter(
      (result) => result.status === "FAILED" || result.status === "IN_PROGRESS"
    ) || []
  if (unresolved.length > 0) {
    throw new Error(
      `Provider subscription cancellation remains unresolved for ${unresolved.length} refunded plan${unresolved.length === 1 ? "" : "s"}`
    )
  }

  return { providerCleanup, reservationCleanup }
}

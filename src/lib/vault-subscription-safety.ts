import { Prisma } from "@prisma/client"
import {
  hashProviderVaultRenewalPlan,
  parseProviderVaultRenewalPlan,
  vaultRenewalPeriodEnd,
} from "./payments/provider-vault-renewal-plan"

const VAULT_PAYMENT_REFERENCE_PREFIX = "vault_payment:"
const VAULT_COURSE_PAYMENT_REFERENCE_PREFIX = "vault_course_payment:"
const VAULT_PROVIDER_TRANSITION_LOCK_PREFIX = "vault_provider_transition:"
const STRIPE_SUBSCRIPTION_ID_PATTERN = /^sub_[A-Za-z0-9]+$/
const LOCAL_PAYMENT_ID_PATTERN = /^[A-Za-z0-9_-]+$/

type VaultProviderTransitionTx = Pick<Prisma.TransactionClient, "$queryRaw">

export type VaultProviderSubscriptionSnapshot = {
  id: string
  status: string
  cancel_at_period_end?: boolean | null
  canceled_at?: number | null
}

export function buildVaultPaymentReference(paymentId: string) {
  const normalized = String(paymentId || "").trim()
  if (!normalized || !LOCAL_PAYMENT_ID_PATTERN.test(normalized)) {
    throw new Error("A valid payment ID is required for Vault access")
  }
  return `${VAULT_PAYMENT_REFERENCE_PREFIX}${normalized}`
}

export function parseVaultPaymentReference(reference: string | null | undefined) {
  const normalized = String(reference || "").trim()
  if (!normalized.startsWith(VAULT_PAYMENT_REFERENCE_PREFIX)) return null
  const paymentId = normalized.slice(VAULT_PAYMENT_REFERENCE_PREFIX.length)
  return LOCAL_PAYMENT_ID_PATTERN.test(paymentId) ? paymentId : null
}

export function buildVaultCoursePaymentReference(paymentId: string) {
  const normalized = String(paymentId || "").trim()
  if (!normalized || !LOCAL_PAYMENT_ID_PATTERN.test(normalized)) {
    throw new Error("A valid payment ID is required for Vault course access")
  }
  return `${VAULT_COURSE_PAYMENT_REFERENCE_PREFIX}${normalized}`
}

export function parseVaultCoursePaymentReference(
  reference: string | null | undefined
) {
  const normalized = String(reference || "").trim()
  if (!normalized.startsWith(VAULT_COURSE_PAYMENT_REFERENCE_PREFIX)) return null
  const paymentId = normalized.slice(VAULT_COURSE_PAYMENT_REFERENCE_PREFIX.length)
  return LOCAL_PAYMENT_ID_PATTERN.test(paymentId) ? paymentId : null
}

export function isStripeSubscriptionReference(reference: string | null | undefined) {
  return STRIPE_SUBSCRIPTION_ID_PATTERN.test(String(reference || "").trim())
}

export function buildVaultProviderTransitionLockKey(vaultSubscriberId: string) {
  const normalized = String(vaultSubscriberId || "").trim()
  if (!normalized || !LOCAL_PAYMENT_ID_PATTERN.test(normalized)) {
    throw new Error("A valid Vault subscriber ID is required for provider serialization")
  }
  return `${VAULT_PROVIDER_TRANSITION_LOCK_PREFIX}${normalized}`
}

/**
 * Cancellation and renewal both change Stripe before reflecting the result
 * locally. Keep those two operations in one per-subscriber critical section so
 * their provider and local writes always have the same order. The row lock also
 * makes webhook/local writes wait until the chosen provider transition commits.
 */
export async function lockVaultProviderTransition(
  tx: VaultProviderTransitionTx,
  vaultSubscriberId: string
) {
  const lockKey = buildVaultProviderTransitionLockKey(vaultSubscriberId)
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`
  )
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "VaultSubscriber" WHERE id = ${vaultSubscriberId} FOR UPDATE`
  )
}

export function isVaultProviderCancellationConfirmed(
  subscription: VaultProviderSubscriptionSnapshot
) {
  return (
    subscription.status === "canceled" ||
    subscription.status === "incomplete_expired" ||
    Boolean(subscription.canceled_at) ||
    subscription.cancel_at_period_end === true
  )
}

export function resolveVaultProviderLocalStatus(
  subscription: VaultProviderSubscriptionSnapshot
) {
  if (isVaultProviderCancellationConfirmed(subscription)) return "cancelled"
  if (subscription.status === "active" || subscription.status === "trialing") {
    return "active"
  }
  if (subscription.status === "past_due" || subscription.status === "unpaid") {
    return "past_due"
  }
  return "paused"
}

/**
 * Paid Vault access is linked to its exact one-time Payment through a
 * namespaced local reference. Full-refund reconciliation holds the Payment
 * row lock before calling this helper, so confirmation cannot create or revive
 * access concurrently with revocation.
 */
export async function revokeVaultAccessForFullyRefundedPayment(
  tx: Prisma.TransactionClient,
  paymentId: string,
  now = new Date()
) {
  const reference = buildVaultPaymentReference(paymentId)
  const courseReference = buildVaultCoursePaymentReference(paymentId)
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      studioId: true,
      clientId: true,
      providerAccountId: true,
      bookingSettlementPlan: true,
      bookingSettlementPlanHash: true,
    },
  })
  let renewalPlan: ReturnType<typeof parseProviderVaultRenewalPlan> | null = null
  try {
    const parsed = parseProviderVaultRenewalPlan(payment?.bookingSettlementPlan)
    if (
      payment &&
      payment.bookingSettlementPlanHash ===
        hashProviderVaultRenewalPlan(parsed) &&
      parsed.studioId === payment.studioId &&
      parsed.clientId === payment.clientId &&
      parsed.providerAccountId === payment.providerAccountId
    ) {
      renewalPlan = parsed
    }
  } catch {
    renewalPlan = null
  }

  let revokedVaultSubscriptions = 0
  const initialSubscriptions = await tx.vaultSubscriber.findMany({
    where: {
      stripeSubscriptionId: reference,
      status: { not: "refunded" },
    },
    select: {
      id: true,
      interval: true,
      startedAt: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
    },
  })
  for (const subscription of initialSubscriptions) {
    if (
      (subscription.interval !== "monthly" &&
        subscription.interval !== "quarterly" &&
        subscription.interval !== "yearly") ||
      Math.abs(
        subscription.currentPeriodStart.getTime() -
          subscription.startedAt.getTime()
      ) >
        5 * 60 * 1000 ||
      subscription.currentPeriodEnd.getTime() !==
        vaultRenewalPeriodEnd(
          subscription.currentPeriodStart,
          subscription.interval
        ).getTime()
    ) {
      // The refunded Payment funded an older period. Preserve a later period
      // that has its own successful Payment instead of revoking unrelated cash.
      continue
    }
    const revoked = await tx.vaultSubscriber.updateMany({
      where: {
        id: subscription.id,
        status: { not: "refunded" },
        currentPeriodStart: subscription.currentPeriodStart,
        currentPeriodEnd: subscription.currentPeriodEnd,
      },
      data: {
        status: "refunded",
        cancelledAt: now,
        currentPeriodEnd: now,
      },
    })
    revokedVaultSubscriptions += revoked.count
    if (revoked.count === 1) {
      await tx.providerBillingAgreement.updateMany({
        where: {
          vaultSubscriberId: subscription.id,
          status: { in: ["ACTIVE", "PAUSED", "PENDING"] },
        },
        data: {
          status: "CANCELED",
          cancelAtPeriodEnd: true,
          canceledAt: now,
          effectiveUntil: now,
        },
      })
    }
  }

  if (renewalPlan) {
    const periodStart = new Date(renewalPlan.periodStart)
    const periodEnd = new Date(renewalPlan.periodEnd)
    const revoked = await tx.vaultSubscriber.updateMany({
      where: {
        id: renewalPlan.vaultSubscriberId,
        clientId: renewalPlan.clientId,
        planId: renewalPlan.vaultPlanId,
        stripeConnectedAccountId: renewalPlan.providerAccountId,
        stripeProcessor: "PROVIDER_NEUTRAL",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        status: { in: ["active", "cancelled", "past_due", "paused"] },
      },
      data: {
        status: "refunded",
        cancelledAt: now,
        currentPeriodEnd: now,
      },
    })
    revokedVaultSubscriptions += revoked.count
    if (revoked.count === 1) {
      await tx.providerBillingAgreement.updateMany({
        where: {
          id: renewalPlan.providerBillingAgreementId,
          vaultSubscriberId: renewalPlan.vaultSubscriberId,
          providerAccountId: renewalPlan.providerAccountId,
          status: { in: ["ACTIVE", "PAUSED", "PENDING"] },
        },
        data: {
          status: "CANCELED",
          cancelAtPeriodEnd: true,
          canceledAt: now,
          effectiveUntil: now,
        },
      })
    }
  }

  // Keep lesson progress for audit/support, but revoke only the exact course
  // entitlement created by this fully-refunded Payment. Other purchases and
  // subscription-backed enrollments are deliberately untouched.
  const revokedCourses = await tx.vaultEnrollment.updateMany({
    where: {
      transactionId: courseReference,
      status: { in: ["ACTIVE", "COMPLETED"] },
    },
    data: {
      status: "CANCELLED",
      expiresAt: now,
    },
  })

  return {
    revokedVaultSubscriptions,
    revokedVaultCourseEnrollments: revokedCourses.count,
  }
}

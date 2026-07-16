import { Prisma } from "@prisma/client"

const VAULT_PAYMENT_REFERENCE_PREFIX = "vault_payment:"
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
  const revoked = await tx.vaultSubscriber.updateMany({
    where: {
      stripeSubscriptionId: reference,
      status: { not: "refunded" },
    },
    data: {
      status: "refunded",
      cancelledAt: now,
      currentPeriodEnd: now,
    },
  })

  return { revokedVaultSubscriptions: revoked.count }
}

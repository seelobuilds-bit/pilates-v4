import type Stripe from "stripe"

const TERMINAL_BACKUP_SUBSCRIPTION_STATUSES = new Set<Stripe.Subscription.Status>([
  "canceled",
  "incomplete_expired",
])

export type BackupSubscriptionFailbackState = {
  terminal: boolean
  status: Stripe.Subscription.Status
  reason: "terminal_status" | "provider_cancelled" | "provider_billing_active"
}

/**
 * Only irreversible provider states are safe during emergency-processor
 * failback. `cancel_at_period_end` is deliberately not terminal: somebody can
 * still remove that flag in Stripe before the period ends.
 */
export function classifyBackupSubscriptionForFailback(
  subscription: Pick<Stripe.Subscription, "status" | "canceled_at">
): BackupSubscriptionFailbackState {
  if (TERMINAL_BACKUP_SUBSCRIPTION_STATUSES.has(subscription.status)) {
    return {
      terminal: true,
      status: subscription.status,
      reason: "terminal_status",
    }
  }

  if (typeof subscription.canceled_at === "number" && subscription.canceled_at > 0) {
    return {
      terminal: true,
      status: subscription.status,
      reason: "provider_cancelled",
    }
  }

  return {
    terminal: false,
    status: subscription.status,
    reason: "provider_billing_active",
  }
}

export function isExactStripeSubscriptionId(value: unknown): value is string {
  return typeof value === "string" && /^sub_[A-Za-z0-9]+$/.test(value)
}

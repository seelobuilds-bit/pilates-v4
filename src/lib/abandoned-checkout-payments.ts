// Abandoned checkout attempts: a PENDING Stripe payment whose PaymentIntent
// never took money because the customer left checkout. Pure helpers only (no
// database or Stripe imports) so the staff client page can share them with the
// clean-up script and the client payment list.

export const ABANDONED_CHECKOUT_FAILURE_MESSAGE =
  "Checkout not completed. Stripe took no payment."

// Anything younger than this may still be an open checkout the customer is
// finishing, so it is never closed or hidden.
export const ABANDONED_CHECKOUT_MIN_AGE_MS = 48 * 60 * 60 * 1000

// Stripe PaymentIntent statuses that mean no money moved and nothing is in
// flight. requires_action / requires_confirmation / processing /
// requires_capture are deliberately excluded: they need a person to look.
const ABANDONED_PAYMENT_INTENT_STATUSES = new Set([
  "requires_payment_method",
  "canceled",
])

export type PendingStripePaymentOutcome =
  | "ABANDONED"
  | "SUCCEEDED_UNRECORDED"
  | "OTHER"

export function isAbandonedPaymentIntentStatus(status: string | null | undefined) {
  return ABANDONED_PAYMENT_INTENT_STATUSES.has(String(status || ""))
}

// Vault subscription checkouts are never closed: the Vault finalizer refuses a
// FAILED payment, so if the customer later paid that same PaymentIntent the
// money could not be recorded against it.
export const VAULT_SUBSCRIPTION_INTENT_TYPE = "vault_subscription"

export function isVaultSubscriptionIntent(metadataType: string | null | undefined) {
  return metadataType === VAULT_SUBSCRIPTION_INTENT_TYPE
}

export function classifyPendingStripePayment(provider: {
  status: string
  amountReceived: number
  metadataType?: string | null
}): PendingStripePaymentOutcome {
  if (provider.status === "succeeded") return "SUCCEEDED_UNRECORDED"
  if (
    isAbandonedPaymentIntentStatus(provider.status) &&
    provider.amountReceived === 0 &&
    !isVaultSubscriptionIntent(provider.metadataType)
  ) {
    return "ABANDONED"
  }
  return "OTHER"
}

export function isPastAbandonedCheckoutGrace(
  createdAt: Date | string,
  now: number = Date.now()
) {
  const createdAtMs = new Date(createdAt).getTime()
  return (
    Number.isFinite(createdAtMs) &&
    now - createdAtMs >= ABANDONED_CHECKOUT_MIN_AGE_MS
  )
}

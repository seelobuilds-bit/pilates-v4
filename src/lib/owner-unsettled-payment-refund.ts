export const OWNER_UNSETTLED_REFUND_CONFIRMATION =
  "REFUND_FULL_UNSETTLED_PAYMENT" as const
export const OWNER_UNSETTLED_REFUND_SOURCE =
  "OWNER_UNSETTLED_PAYMENT_REFUND" as const
export const OWNER_SETTLED_STRIPE_REFUND_CONFIRMATION =
  "REFUND_FULL_STRIPE_PAYMENT" as const
export const OWNER_SETTLED_STRIPE_REFUND_SOURCE =
  "OWNER_SETTLED_STRIPE_PAYMENT_REFUND" as const

const BLOCKING_REFUND_STATUSES = new Set([
  "REQUESTING",
  "PENDING",
  "REQUIRES_ACTION",
  "SUCCEEDED",
])

export type OwnerUnsettledLocalPayment = {
  id: string
  amount: number
  currency: string
  status: string
  origin: string
  stripeProcessor: string
  stripePaymentIntentId: string | null
  stripeConnectedAccountId: string | null
  bookingCount: number
  creditGrantCount: number
  creditLedgerCount: number
  refunds: Array<{ status: string }>
}

export type OwnerUnsettledProviderPayment = {
  id: string
  status: string
  amount: number
  amountReceived: number
  currency: string
  chargeId: string | null
  amountRefunded: number
  hasRefundInFlight: boolean
}

export type OwnerSettledStripeLocalPayment = OwnerUnsettledLocalPayment & {
  creditGrants: Array<{
    status: string
    totalCredits: number
    remainingCredits: number
  }>
}

export type OwnerUnsettledRefundAssessment = {
  displayStatus: string
  refundEligible: boolean
  refundBlockedReason: string | null
}

function firstRefundBlockReason(
  payment: OwnerUnsettledLocalPayment,
  provider: OwnerUnsettledProviderPayment
) {
  if (payment.status !== "PENDING") {
    return "Only an unsettled CURRENT payment can use this refund action."
  }
  if (payment.origin !== "BOOKING") {
    return "Only an unsettled booking payment can use this refund action."
  }
  if (payment.stripeProcessor !== "BACKUP") {
    return "This action is limited to the audited backup payment processor."
  }
  if (!payment.stripePaymentIntentId || !payment.stripeConnectedAccountId) {
    return "The payment does not have a complete, pinned Stripe identity."
  }
  if (provider.id !== payment.stripePaymentIntentId) {
    return "Stripe returned a different payment identity."
  }
  if (provider.status !== "succeeded") {
    return "Stripe has not confirmed that this payment succeeded."
  }
  if (
    !Number.isSafeInteger(payment.amount) ||
    payment.amount <= 0 ||
    provider.amount !== payment.amount ||
    provider.amountReceived !== payment.amount
  ) {
    return "Stripe and CURRENT do not agree on the captured amount."
  }
  if (provider.currency.toLowerCase() !== payment.currency.toLowerCase()) {
    return "Stripe and CURRENT do not agree on the payment currency."
  }
  if (!provider.chargeId) {
    return "Stripe has not returned a charge identity for this payment."
  }
  if (!Number.isSafeInteger(provider.amountRefunded) || provider.amountRefunded < 0) {
    return "Stripe returned an invalid refunded amount."
  }
  if (provider.amountRefunded > 0) {
    return provider.amountRefunded >= provider.amount
      ? "Stripe has already fully refunded this payment."
      : "Stripe has already partially refunded this payment."
  }
  if (provider.hasRefundInFlight) {
    return "Stripe already has a refund in progress for this payment."
  }
  if (payment.bookingCount > 0) {
    return "This payment already has bookings and must use booking-aware refund controls."
  }
  if (payment.creditGrantCount > 0 || payment.creditLedgerCount > 0) {
    return "This payment already has linked credits and must be reconciled before refunding."
  }
  if (payment.refunds.some((refund) => BLOCKING_REFUND_STATUSES.has(refund.status))) {
    return "A refund already exists or is being processed for this payment."
  }
  return null
}

export function assessOwnerUnsettledPaymentRefund(
  payment: OwnerUnsettledLocalPayment,
  provider: OwnerUnsettledProviderPayment
): OwnerUnsettledRefundAssessment {
  const refundBlockedReason = firstRefundBlockReason(payment, provider)
  const displayStatus =
    provider.amountRefunded >= provider.amount && provider.amount > 0
      ? "REFUNDED"
      : provider.amountRefunded > 0
        ? "PARTIALLY REFUNDED"
        : provider.status === "succeeded"
          ? "CHARGED"
          : provider.status.replaceAll("_", " ").toUpperCase()

  return {
    displayStatus,
    refundEligible: refundBlockedReason === null,
    refundBlockedReason,
  }
}

function firstSettledStripeRefundBlockReason(
  payment: OwnerSettledStripeLocalPayment,
  provider: OwnerUnsettledProviderPayment
) {
  if (payment.status !== "SUCCEEDED") {
    return "Only a fully settled Stripe payment can use this refund action."
  }
  if (payment.stripeProcessor !== "PRIMARY" && payment.stripeProcessor !== "BACKUP") {
    return "This payment does not have a supported pinned Stripe processor."
  }
  if (!payment.stripePaymentIntentId || !payment.stripeConnectedAccountId) {
    return "The payment does not have a complete, pinned Stripe identity."
  }
  if (provider.id !== payment.stripePaymentIntentId) {
    return "Stripe returned a different payment identity."
  }
  if (provider.status !== "succeeded" || !provider.chargeId) {
    return "Stripe has not confirmed a captured charge for this payment."
  }
  if (
    !Number.isSafeInteger(payment.amount) ||
    payment.amount <= 0 ||
    provider.amount !== payment.amount ||
    provider.amountReceived !== payment.amount
  ) {
    return "Stripe and CURRENT do not agree on the captured amount."
  }
  if (provider.currency.toLowerCase() !== payment.currency.toLowerCase()) {
    return "Stripe and CURRENT do not agree on the payment currency."
  }
  if (!Number.isSafeInteger(provider.amountRefunded) || provider.amountRefunded < 0) {
    return "Stripe returned an invalid refunded amount."
  }
  if (provider.amountRefunded > 0) {
    return provider.amountRefunded >= provider.amount
      ? "Stripe has already fully refunded this payment."
      : "Stripe has already partially refunded this payment."
  }
  if (provider.hasRefundInFlight) {
    return "Stripe already has a refund in progress for this payment."
  }
  if (payment.bookingCount > 1) {
    return "This payment covers more than one booking and needs booking-by-booking review."
  }
  if (
    payment.creditGrants.some(
      (grant) =>
        grant.status !== "REFUNDED" &&
        grant.status !== "VOID" &&
        grant.remainingCredits < grant.totalCredits
    )
  ) {
    return "Some credits from this payment have already been used and need entitlement review before refunding."
  }
  if (payment.refunds.some((refund) => BLOCKING_REFUND_STATUSES.has(refund.status))) {
    return "A refund already exists or is being processed for this payment."
  }
  return null
}

export function assessOwnerSettledStripePaymentRefund(
  payment: OwnerSettledStripeLocalPayment,
  provider: OwnerUnsettledProviderPayment
): OwnerUnsettledRefundAssessment {
  const refundBlockedReason = firstSettledStripeRefundBlockReason(payment, provider)
  const displayStatus =
    provider.amountRefunded >= provider.amount && provider.amount > 0
      ? "REFUNDED"
      : provider.amountRefunded > 0
        ? "PARTIALLY REFUNDED"
        : provider.status === "succeeded"
          ? "CHARGED"
          : provider.status.replaceAll("_", " ").toUpperCase()

  return {
    displayStatus,
    refundEligible: refundBlockedReason === null,
    refundBlockedReason,
  }
}

export function ownerUnsettledRefundOperationKey(paymentId: string) {
  return `owner-unsettled-full-refund:${paymentId}`
}

export function ownerSettledStripeRefundOperationKey(paymentId: string) {
  return `owner-stripe-full-refund:${paymentId}`
}

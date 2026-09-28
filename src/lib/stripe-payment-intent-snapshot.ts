import type { OwnerUnsettledProviderPayment } from "./owner-unsettled-payment-refund"
import {
  getStripeRequestOptions,
  getStripeRuntime,
  type StripeRuntime,
} from "./stripe-payment-processor"
import { requirePinnedPaymentRefundScope } from "./stripe-refunds"

export type StripePaymentIntentSnapshot = OwnerUnsettledProviderPayment & {
  // PaymentIntent metadata "type" (for example "vault_subscription"), so the
  // clean-up script can leave checkouts it must never close alone.
  metadataType: string | null
}

// Reads a legacy Stripe payment's live PaymentIntent state from the processor
// and account the Payment is pinned to. Shared by the staff client page's
// provider check and the abandoned-checkout clean-up script so both read Stripe
// the same way. Read-only: it never confirms, cancels or refunds anything.
export async function retrieveStripePaymentIntentSnapshot(
  payment: {
    stripeProcessor: unknown
    stripeConnectedAccountId: string | null
    stripePaymentIntentId: string | null
  },
  // Offline scripts may read through a restricted read-only key for the same
  // pinned account instead of the app's configured secret key.
  runtimeOverride?: Pick<StripeRuntime, "stripe" | "connectedAccountId">
): Promise<StripePaymentIntentSnapshot> {
  const scope = requirePinnedPaymentRefundScope(payment)
  const runtime = runtimeOverride ?? getStripeRuntime(scope.processor, scope.accountScopeId)
  if (!payment.stripePaymentIntentId) {
    throw new Error("Payment is missing its Stripe PaymentIntent")
  }
  const paymentIntent = await runtime.stripe.paymentIntents.retrieve(
    payment.stripePaymentIntentId,
    { expand: ["latest_charge"] },
    getStripeRequestOptions(runtime)
  )
  const expandedCharge =
    paymentIntent.latest_charge && typeof paymentIntent.latest_charge === "object"
      ? paymentIntent.latest_charge as unknown as {
          id?: string
          amount?: number
          amount_refunded?: number
          currency?: string
          status?: string
          paid?: boolean
          captured?: boolean
        }
      : null
  const expandedAmountRefunded = expandedCharge?.amount_refunded
  const metadataType = typeof paymentIntent.metadata?.type === "string" ? paymentIntent.metadata.type : null

  if (paymentIntent.status !== "succeeded") {
    const snapshot = {
      id: paymentIntent.id,
      status: paymentIntent.status,
      amount: paymentIntent.amount,
      amountReceived: paymentIntent.amount_received,
      currency: paymentIntent.currency,
      chargeId: null,
      amountRefunded: 0,
      hasRefundInFlight: false,
    } satisfies OwnerUnsettledProviderPayment
    return { ...snapshot, metadataType }
  }

  if (
    !expandedCharge?.id ||
    expandedCharge.status !== "succeeded" ||
    expandedCharge.paid !== true ||
    expandedCharge.captured !== true ||
    expandedCharge.amount !== paymentIntent.amount ||
    expandedCharge.currency?.toLowerCase() !== paymentIntent.currency.toLowerCase() ||
    !Number.isSafeInteger(expandedAmountRefunded) ||
    typeof expandedAmountRefunded !== "number" ||
    expandedAmountRefunded < 0
  ) {
    throw new Error("Stripe did not return a complete captured charge snapshot")
  }
  const providerRefunds = await runtime.stripe.refunds.list(
    { payment_intent: paymentIntent.id, limit: 100 },
    getStripeRequestOptions(runtime)
  )
  if (providerRefunds.has_more) {
    throw new Error("Stripe refund history exceeded the safe review limit")
  }

  const snapshot = {
    id: paymentIntent.id,
    status: paymentIntent.status,
    amount: paymentIntent.amount,
    amountReceived: paymentIntent.amount_received,
    currency: paymentIntent.currency,
    chargeId: expandedCharge.id,
    amountRefunded: expandedAmountRefunded,
    hasRefundInFlight: providerRefunds.data.some((refund) =>
      refund.status === "pending" || refund.status === "requires_action"
    ),
  } satisfies OwnerUnsettledProviderPayment
  return { ...snapshot, metadataType }
}

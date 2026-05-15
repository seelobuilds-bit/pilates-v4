import type Stripe from "stripe"

type InvoiceConfirmationSecret = {
  type?: string | null
  client_secret?: string | null
}

type InvoiceWithPaymentIntent = Stripe.Invoice & {
  confirmation_secret?: InvoiceConfirmationSecret | null
  payment_intent?: string | Stripe.PaymentIntent | null
}

export type ResolvedInvoicePaymentIntent = {
  id: string
  clientSecret: string
  source: "expanded_payment_intent" | "confirmation_secret"
}

export function subscriptionLatestInvoiceId(latestInvoice: string | Stripe.Invoice | null | undefined) {
  if (!latestInvoice) return null
  return typeof latestInvoice === "string" ? latestInvoice : latestInvoice.id || null
}

export function paymentIntentIdFromClientSecret(clientSecret: string | null | undefined) {
  if (!clientSecret) return null

  const secretMarker = "_secret_"
  const markerIndex = clientSecret.indexOf(secretMarker)
  if (markerIndex <= 0) return null

  const paymentIntentId = clientSecret.slice(0, markerIndex)
  return paymentIntentId.startsWith("pi_") ? paymentIntentId : null
}

export function resolveSubscriptionInvoicePaymentIntent(
  latestInvoice: string | Stripe.Invoice | null | undefined
): ResolvedInvoicePaymentIntent | null {
  if (!latestInvoice || typeof latestInvoice === "string") return null

  const invoice = latestInvoice as InvoiceWithPaymentIntent
  const rawPaymentIntent = invoice.payment_intent
  const expandedPaymentIntent =
    rawPaymentIntent && typeof rawPaymentIntent !== "string" ? rawPaymentIntent : null

  if (expandedPaymentIntent?.id && expandedPaymentIntent.client_secret) {
    return {
      id: expandedPaymentIntent.id,
      clientSecret: expandedPaymentIntent.client_secret,
      source: "expanded_payment_intent",
    }
  }

  const confirmationSecret = invoice.confirmation_secret
  if (confirmationSecret?.type !== "payment_intent") return null

  const paymentIntentId = paymentIntentIdFromClientSecret(confirmationSecret.client_secret)
  if (!paymentIntentId || !confirmationSecret.client_secret) return null

  return {
    id: paymentIntentId,
    clientSecret: confirmationSecret.client_secret,
    source: "confirmation_secret",
  }
}

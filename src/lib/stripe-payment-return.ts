export const STRIPE_PAYMENT_RETURN_KINDS = [
  "booking",
  "credits",
  "subscription",
] as const

export type StripePaymentReturnKind =
  (typeof STRIPE_PAYMENT_RETURN_KINDS)[number]

export const STRIPE_PAYMENT_RETURN_SOURCES = [
  "book",
  "embed",
  "account",
] as const

export type StripePaymentReturnSource =
  (typeof STRIPE_PAYMENT_RETURN_SOURCES)[number]

export function parseStripePaymentReturnKind(
  value: string | null | undefined
): StripePaymentReturnKind | null {
  return STRIPE_PAYMENT_RETURN_KINDS.includes(
    value as StripePaymentReturnKind
  )
    ? (value as StripePaymentReturnKind)
    : null
}

export function parseStripePaymentReturnSource(
  value: string | null | undefined
): StripePaymentReturnSource {
  return STRIPE_PAYMENT_RETURN_SOURCES.includes(
    value as StripePaymentReturnSource
  )
    ? (value as StripePaymentReturnSource)
    : "book"
}

export function stripePaymentConfirmationPath(
  subdomain: string,
  kind: StripePaymentReturnKind
) {
  const encodedSubdomain = encodeURIComponent(subdomain)
  if (kind === "credits") {
    return `/api/booking/${encodedSubdomain}/confirm-credit-purchase`
  }
  if (kind === "subscription") {
    return `/api/booking/${encodedSubdomain}/confirm-subscription`
  }
  return `/api/booking/${encodedSubdomain}/confirm-payment`
}

export function stripePaymentReturnDestination(
  subdomain: string,
  source: StripePaymentReturnSource
) {
  const encodedSubdomain = encodeURIComponent(subdomain)
  if (source === "embed") return `/${encodedSubdomain}/embed`
  if (source === "account") return `/${encodedSubdomain}/account`
  return `/${encodedSubdomain}/book`
}

export function buildStripePaymentReturnUrl(input: {
  origin: string
  subdomain: string
  paymentId: string
  kind: StripePaymentReturnKind
  source: StripePaymentReturnSource
}) {
  const origin = input.origin.replace(/\/+$/, "")
  const params = new URLSearchParams({
    payment_id: input.paymentId,
    checkout_intent: input.kind,
    return_source: input.source,
  })
  return `${origin}/${encodeURIComponent(input.subdomain)}/payment-return?${params.toString()}`
}

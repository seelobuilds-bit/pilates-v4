import type {
  PaymentProviderName,
  ProviderPaymentResult,
} from "./provider-types"

const SQUARE_ORDER_REFERENCE_PREFIX = "sq-order:"
const MAX_PROVIDER_ALIAS_COMPONENT_LENGTH = 240

function exactProviderAliasComponent(value: unknown) {
  if (
    typeof value !== "string" ||
    !value ||
    value !== value.trim() ||
    value.length > MAX_PROVIDER_ALIAS_COMPONENT_LENGTH ||
    /[\r\n\0]/.test(value)
  ) {
    return null
  }
  return value
}

export function squareOrderPaymentReference(orderId: unknown) {
  const exactOrderId = exactProviderAliasComponent(orderId)
  return exactOrderId
    ? `${SQUARE_ORDER_REFERENCE_PREFIX}${exactOrderId}`
    : null
}

export function parseSquareOrderPaymentReference(reference: unknown) {
  if (
    typeof reference !== "string" ||
    !reference.startsWith(SQUARE_ORDER_REFERENCE_PREFIX)
  ) {
    return null
  }
  const orderId = exactProviderAliasComponent(
    reference.slice(SQUARE_ORDER_REFERENCE_PREFIX.length)
  )
  return orderId && squareOrderPaymentReference(orderId) === reference
    ? orderId
    : null
}

/**
 * Immutable aliases returned by the provider's canonical payment read. These
 * aliases may bridge a checkout resource to its resulting payment, but they
 * must never be inferred from amount, time, customer, or unverified input.
 */
export function providerPaymentResultReferenceAliases(
  result: ProviderPaymentResult
) {
  if (result.provider !== "SQUARE") return []
  const orderReference = squareOrderPaymentReference(
    result.rawReference?.orderId
  )
  return orderReference ? [orderReference] : []
}

export function providerPaymentResultMatchesExactReference(
  reference: string | null | undefined,
  result: ProviderPaymentResult
) {
  if (!reference) return false
  // A Square order alias is not itself a payment id. Even while an order is
  // unpaid, accept it only when the canonical Square result repeats the exact
  // order identity in rawReference.
  if (parseSquareOrderPaymentReference(reference)) {
    return providerPaymentResultReferenceAliases(result).includes(reference)
  }
  return (
    reference === result.providerPaymentId ||
    reference === result.providerChargeId ||
    providerPaymentResultReferenceAliases(result).includes(reference)
  )
}

/**
 * Aliases carried by a verified webhook. They are lookup hints only; callers
 * must still retrieve the webhook's exact payment and verify its canonical
 * provider result before changing money or entitlement state.
 */
export function providerWebhookPaymentReferenceAliases(
  provider: PaymentProviderName,
  payload: unknown
) {
  if (
    provider !== "SQUARE" ||
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    return []
  }
  const orderReference = squareOrderPaymentReference(
    (payload as Record<string, unknown>).orderId
  )
  return orderReference ? [orderReference] : []
}

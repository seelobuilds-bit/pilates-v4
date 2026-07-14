type StoreOrderPaymentLocationEvidence = {
  provider: "STRIPE" | "RYFT"
  providerAccountScopeId: string | null
  stripeConnectedAccountId: string | null
  checkoutContext: unknown
}

function readCheckoutLocationId(checkoutContext: unknown) {
  if (!checkoutContext || typeof checkoutContext !== "object" || Array.isArray(checkoutContext)) {
    return null
  }

  const locationId = (checkoutContext as Record<string, unknown>).locationId
  return typeof locationId === "string" && locationId.trim() ? locationId.trim() : null
}

/**
 * Match a paid store order to a report location without treating a shared/global
 * Ryft account as location evidence. New staff sales carry their exact location
 * in checkoutContext. The account-scope fallback is deliberately limited to
 * older payments routed through an account assigned to that location.
 */
export function storeOrderPaymentMatchesReportLocation(args: {
  paymentProvider: "STRIPE" | "RYFT"
  locationId: string
  locationAccountScopeIds: string[]
  payment: StoreOrderPaymentLocationEvidence | null
}) {
  const { paymentProvider, locationId, locationAccountScopeIds, payment } = args
  if (!payment || payment.provider !== paymentProvider) return false

  if (paymentProvider === "STRIPE") {
    return Boolean(
      payment.stripeConnectedAccountId &&
        locationAccountScopeIds.includes(payment.stripeConnectedAccountId)
    )
  }

  const checkoutLocationId = readCheckoutLocationId(payment.checkoutContext)
  if (checkoutLocationId) return checkoutLocationId === locationId

  return Boolean(
    payment.providerAccountScopeId &&
      locationAccountScopeIds.includes(payment.providerAccountScopeId)
  )
}

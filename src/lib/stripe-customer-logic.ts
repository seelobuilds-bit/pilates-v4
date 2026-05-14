export function resolveAccountScopedStripeCustomerId(params: {
  mappedCustomerId?: string | null
  legacyCustomerId?: string | null
  connectedAccountId?: string | null
  legacyStudioStripeAccountId?: string | null
}) {
  if (params.mappedCustomerId) return params.mappedCustomerId

  if (
    params.legacyCustomerId &&
    (!params.connectedAccountId || params.connectedAccountId === params.legacyStudioStripeAccountId)
  ) {
    return params.legacyCustomerId
  }

  return null
}

export type MarketingConsentSource = "OWNER" | "CLIENT_SIGNUP" | "CLIENT_PROFILE" | "PUBLIC_CHECKOUT"

export function coerceMarketingConsent(value: unknown) {
  return value === true || value === "true"
}

export function marketingConsentCreateData(input: {
  emailOptIn: unknown
  smsOptIn: unknown
  phone?: string | null
  source: MarketingConsentSource
}) {
  const marketingEmailOptIn = coerceMarketingConsent(input.emailOptIn)
  const marketingSmsOptIn = coerceMarketingConsent(input.smsOptIn) && Boolean(input.phone?.trim())
  const consentGranted = marketingEmailOptIn || marketingSmsOptIn

  return {
    marketingEmailOptIn,
    marketingSmsOptIn,
    marketingConsentSource: consentGranted ? input.source : null,
    marketingConsentUpdatedAt: consentGranted ? new Date() : null,
  }
}

export function marketingConsentUpdateData(input: {
  body: Record<string, unknown>
  current: {
    marketingEmailOptIn: boolean
    marketingSmsOptIn: boolean
    marketingConsentSource?: string | null
    marketingConsentUpdatedAt?: Date | null
  }
  phone?: string | null
  source: MarketingConsentSource
}) {
  const hasEmail = Object.prototype.hasOwnProperty.call(input.body, "marketingEmailOptIn")
  const hasSms = Object.prototype.hasOwnProperty.call(input.body, "marketingSmsOptIn")
  if (!hasEmail && !hasSms) return {}

  const marketingEmailOptIn = hasEmail
    ? coerceMarketingConsent(input.body.marketingEmailOptIn)
    : input.current.marketingEmailOptIn
  const requestedSmsOptIn = hasSms
    ? coerceMarketingConsent(input.body.marketingSmsOptIn) && Boolean(input.phone?.trim())
    : input.current.marketingSmsOptIn
  const marketingSmsOptIn = requestedSmsOptIn && Boolean(input.phone?.trim())

  return {
    marketingEmailOptIn,
    marketingSmsOptIn,
    marketingConsentSource: input.source,
    marketingConsentUpdatedAt: new Date(),
  }
}

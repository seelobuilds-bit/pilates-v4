export type MarketingConsentSource = "OWNER" | "CLIENT_SIGNUP" | "CLIENT_PROFILE" | "PUBLIC_CHECKOUT"

export function coerceMarketingConsent(value: unknown) {
  return value === true || value === "true"
}

// SMS consent is recorded as the person gave it, whether or not they have given
// a phone number yet. Nothing can be texted without a number (reachability
// checks for one), and if they add one later their yes is already on file.
export function marketingConsentCreateData(input: {
  emailOptIn: unknown
  smsOptIn: unknown
  phone?: string | null
  source: MarketingConsentSource
}) {
  const marketingEmailOptIn = coerceMarketingConsent(input.emailOptIn)
  const marketingSmsOptIn = coerceMarketingConsent(input.smsOptIn)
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
  const marketingSmsOptIn = hasSms
    ? coerceMarketingConsent(input.body.marketingSmsOptIn)
    : input.current.marketingSmsOptIn

  return {
    marketingEmailOptIn,
    marketingSmsOptIn,
    marketingConsentSource: input.source,
    marketingConsentUpdatedAt: new Date(),
  }
}

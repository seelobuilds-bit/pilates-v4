export type ProviderCurrencyAccount = {
  currency: string
  locationId?: string | null
  isDefault: boolean
  status: string
  chargesEnabled: boolean
  payoutsEnabled: boolean
  onboardingComplete: boolean
  disabledAt: Date | string | null
}

export type ProviderCurrencyStudio = {
  paymentProvider?: string | null
  stripeCurrency?: string | null
  country?: string | null
  paymentAccounts?: readonly ProviderCurrencyAccount[] | null
}

function readyRyftAccount(account: ProviderCurrencyAccount) {
  return (
    account.disabledAt === null &&
    account.status === "ACTIVE" &&
    account.chargesEnabled &&
    account.payoutsEnabled &&
    account.onboardingComplete
  )
}

function countryCurrency(country: string | null | undefined) {
  return country === "IE" ? "eur" : country === "US" ? "usd" : "gbp"
}

/**
 * Resolve the currency shown for provider-neutral studio summaries. Location
 * accounts never become the studio-wide fallback; their currency belongs on
 * location-specific views and payment routes.
 */
export function resolveProviderDefaultCurrency(studio: ProviderCurrencyStudio) {
  if (studio.paymentProvider !== "RYFT") {
    return (studio.stripeCurrency || countryCurrency(studio.country)).toLowerCase()
  }

  const globalAccounts = (studio.paymentAccounts || []).filter(
    (account) => !account.locationId
  )
  const configuredDefaults = globalAccounts.filter(
    (account) => account.isDefault && account.disabledAt === null
  )
  const selected =
    configuredDefaults.length === 1
      ? configuredDefaults.find(readyRyftAccount) || configuredDefaults[0]
      : null

  return (selected?.currency || countryCurrency(studio.country)).toLowerCase()
}

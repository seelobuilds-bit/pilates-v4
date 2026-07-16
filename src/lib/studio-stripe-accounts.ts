import { db } from "./db"
import { normalizeCurrencyCode } from "./currency-minor-units"

export type ResolvedStudioStripeAccount = {
  studioId: string
  accountId: string | null
  accountRecordId: string | null
  currency: string
  chargesEnabled: boolean
  payoutsEnabled: boolean
  onboardingComplete: boolean
  label: string
  locationId: string | null
  source: "location" | "currency" | "default" | "legacy" | "none"
}

export type StudioStripeCandidate = {
  id: string
  label: string
  stripeAccountId: string
  currency: string
  locationId: string | null
  isDefault: boolean
  chargesEnabled: boolean
  payoutsEnabled: boolean
  onboardingComplete: boolean
  disabledAt: Date | null
  status: "PENDING" | "ACTIVE" | "RESTRICTED" | "DISABLED"
}

export type StudioStripeRoutingSource = {
  id: string
  stripeAccountId: string | null
  stripeChargesEnabled: boolean
  stripePayoutsEnabled: boolean
  stripeOnboardingComplete: boolean
  stripeCurrency: string | null
  multiStripeAccountsAllowed?: boolean | null
  multiStripeAccountsEnabled?: boolean | null
  stripeAccounts?: StudioStripeCandidate[]
}

function isUsableAccount(account: StudioStripeCandidate) {
  return account.disabledAt == null && account.status !== "DISABLED" && account.chargesEnabled
}

function fromAccount(
  studioId: string,
  account: StudioStripeCandidate,
  source: ResolvedStudioStripeAccount["source"]
): ResolvedStudioStripeAccount {
  return {
    studioId,
    accountId: account.stripeAccountId,
    accountRecordId: account.id,
    currency: normalizeCurrencyCode(account.currency),
    chargesEnabled: account.chargesEnabled,
    payoutsEnabled: account.payoutsEnabled,
    onboardingComplete: account.onboardingComplete,
    label: account.label,
    locationId: account.locationId,
    source,
  }
}

export function resolveStripeAccountFromStudio(
  studio: StudioStripeRoutingSource,
  options: { locationId?: string | null; currency?: string | null } = {}
): ResolvedStudioStripeAccount {
  const requestedCurrency = normalizeCurrencyCode(options.currency || studio.stripeCurrency)
  const accounts = (studio.stripeAccounts || []).filter(isUsableAccount)

  if (studio.multiStripeAccountsAllowed && studio.multiStripeAccountsEnabled && accounts.length > 0) {
    const locationMatch = options.locationId
      ? accounts.find((account) => account.locationId === options.locationId)
      : null
    if (locationMatch) return fromAccount(studio.id, locationMatch, "location")

    const currencyMatch = accounts.find((account) => normalizeCurrencyCode(account.currency) === requestedCurrency)
    if (currencyMatch) return fromAccount(studio.id, currencyMatch, "currency")

    const defaultAccount = accounts.find((account) => account.isDefault) || accounts[0]
    if (defaultAccount) return fromAccount(studio.id, defaultAccount, "default")
  }

  if (studio.stripeAccountId) {
    return {
      studioId: studio.id,
      accountId: studio.stripeAccountId,
      accountRecordId: null,
      currency: requestedCurrency,
      chargesEnabled: studio.stripeChargesEnabled,
      payoutsEnabled: studio.stripePayoutsEnabled,
      onboardingComplete: studio.stripeOnboardingComplete,
      label: "Primary account",
      locationId: null,
      source: "legacy",
    }
  }

  return {
    studioId: studio.id,
    accountId: null,
    accountRecordId: null,
    currency: requestedCurrency,
    chargesEnabled: false,
    payoutsEnabled: false,
    onboardingComplete: false,
    label: "No payment account",
    locationId: null,
    source: "none",
  }
}

export function resolveStripeCurrencyFromStudio(
  studio: StudioStripeRoutingSource,
  options: { locationId?: string | null; currency?: string | null } = {}
) {
  const requestedCurrency = normalizeCurrencyCode(options.currency || studio.stripeCurrency)
  const accounts = (studio.stripeAccounts || []).filter(
    (account) => account.disabledAt == null && account.status !== "DISABLED"
  )

  if (studio.multiStripeAccountsAllowed && studio.multiStripeAccountsEnabled && accounts.length > 0) {
    const locationMatch = options.locationId
      ? accounts.find((account) => account.locationId === options.locationId)
      : null
    if (locationMatch) return normalizeCurrencyCode(locationMatch.currency)

    const currencyMatch = accounts.find(
      (account) => normalizeCurrencyCode(account.currency) === requestedCurrency
    )
    if (currencyMatch) return normalizeCurrencyCode(currencyMatch.currency)

    const defaultAccount = accounts.find((account) => account.isDefault) || accounts[0]
    if (defaultAccount) return normalizeCurrencyCode(defaultAccount.currency)
  }

  return requestedCurrency
}

function normalizeKnownCurrencyCode(value: string | null | undefined) {
  const normalized = value?.trim().toLowerCase()
  return normalized || null
}

/**
 * Resolve a currency only from durable payment or studio routing data. Unlike
 * normalizeCurrencyCode, this deliberately returns null when no currency is
 * configured so cancellation/refund messaging cannot silently become USD.
 * A recorded Payment is authoritative even if the studio routing later
 * changes; otherwise a location account takes precedence over studio default.
 */
export function resolveKnownStripeCurrencyFromStudio(
  studio: StudioStripeRoutingSource,
  options: {
    locationId?: string | null
    paymentCurrency?: string | null
  } = {}
) {
  const paymentCurrency = normalizeKnownCurrencyCode(options.paymentCurrency)
  if (paymentCurrency) return paymentCurrency

  const studioCurrency = normalizeKnownCurrencyCode(studio.stripeCurrency)
  const accounts = (studio.stripeAccounts || []).filter(
    (account) => account.disabledAt == null && account.status !== "DISABLED"
  )

  if (studio.multiStripeAccountsAllowed && studio.multiStripeAccountsEnabled && accounts.length > 0) {
    const locationMatch = options.locationId
      ? accounts.find((account) => account.locationId === options.locationId)
      : null
    const locationCurrency = normalizeKnownCurrencyCode(locationMatch?.currency)
    if (locationCurrency) return locationCurrency

    const currencyMatch = studioCurrency
      ? accounts.find(
          (account) => normalizeKnownCurrencyCode(account.currency) === studioCurrency
        )
      : null
    const selectedAccount =
      currencyMatch || accounts.find((account) => account.isDefault) || accounts[0]
    const accountCurrency = normalizeKnownCurrencyCode(selectedAccount?.currency)
    if (accountCurrency) return accountCurrency
  }

  return studioCurrency
}

export async function resolveStudioStripeAccount(
  studioId: string,
  options: { locationId?: string | null; currency?: string | null } = {}
) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      stripeAccountId: true,
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeOnboardingComplete: true,
      stripeCurrency: true,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      stripeAccounts: {
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        select: {
          id: true,
          label: true,
          stripeAccountId: true,
          currency: true,
          locationId: true,
          isDefault: true,
          chargesEnabled: true,
          payoutsEnabled: true,
          onboardingComplete: true,
          disabledAt: true,
          status: true,
        },
      },
    },
  })

  if (!studio) return null
  return resolveStripeAccountFromStudio(studio, options)
}

export function assertStripeAccountCanCharge(account: ResolvedStudioStripeAccount | null) {
  if (!account?.accountId || !account.chargesEnabled) {
    throw new Error("This studio has not set up payments for the selected location yet")
  }
}

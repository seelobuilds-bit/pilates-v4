import type { PaymentAccount } from "@prisma/client"
import { normalizeCurrencyCode } from "./currency-minor-units"
import { db } from "./db"
import { resolvePaymentProviderForStudio } from "./payments/config"
import { PAYMENT_PROVIDER_RYFT } from "./payments/provider"
import { getRyftPublicConfig } from "./ryft/config"

export type RyftPaymentAccountRoute = {
  provider: "RYFT"
  paymentAccountId: string
  accountScopeId: string
  providerAccountId: string
  locationId: string | null
  currency: string
  country: string | null
  label: string
}

export type RyftPaymentRoute = RyftPaymentAccountRoute & {
  publicKey: string
}

export class RyftPaymentRoutingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RyftPaymentRoutingError"
  }
}

export type RyftRoutablePaymentAccount = Pick<
  PaymentAccount,
  | "id"
  | "provider"
  | "providerAccountId"
  | "locationId"
  | "currency"
  | "isDefault"
  | "status"
  | "chargesEnabled"
  | "payoutsEnabled"
  | "detailsSubmitted"
  | "onboardingComplete"
  | "disabledAt"
>

export function isRyftPaymentAccountReady(account: RyftRoutablePaymentAccount) {
  return (
    account.provider === PAYMENT_PROVIDER_RYFT &&
    account.status === "ACTIVE" &&
    account.chargesEnabled &&
    account.payoutsEnabled &&
    account.detailsSubmitted &&
    account.onboardingComplete &&
    account.disabledAt === null &&
    /^ac_/i.test(account.providerAccountId)
  )
}

export function selectRyftPaymentAccount<T extends RyftRoutablePaymentAccount>(
  accounts: readonly T[],
  input: { locationId?: string | null; currency?: string | null }
): T | null {
  const currency = input.currency ? normalizeCurrencyCode(input.currency) : null
  const candidates = accounts.filter(isRyftPaymentAccountReady)
  const configuredDefaults = accounts.filter(
    (account) => account.isDefault && account.disabledAt === null
  )
  const readyGlobalDefaults = candidates.filter(
    (account) => account.isDefault && account.locationId === null
  )
  // The global default is the financial failover boundary for every location.
  // If it is missing, duplicated, assigned to a location, or not charge-ready,
  // stop all new routing instead of silently selecting a different legal entity.
  if (
    configuredDefaults.length !== 1 ||
    readyGlobalDefaults.length !== 1 ||
    configuredDefaults[0].id !== readyGlobalDefaults[0].id
  ) {
    return null
  }
  const globalDefault = readyGlobalDefaults[0]
  const locationAccounts = input.locationId
    ? accounts.filter((account) => account.locationId === input.locationId)
    : []
  const readyLocationAccounts = input.locationId
    ? candidates.filter((account) => account.locationId === input.locationId)
    : []
  // Existing bad data must fail closed too. The product has no location-level
  // currency selector, so two ready accounts on one location are ambiguous.
  if (readyLocationAccounts.length > 1) return null
  const locationMatch = input.locationId
    ? readyLocationAccounts.find(
        (account) =>
          (!currency || normalizeCurrencyCode(account.currency) === currency)
      ) || readyLocationAccounts[0]
    : null
  if (locationMatch) return locationMatch
  // If the location was explicitly assigned an account, a restricted or
  // mismatched assignment is a hard stop. Do not route its money through a
  // different legal entity just because the currency happens to match.
  if (locationAccounts.length > 0) return null

  // A location-specific account must never become the accidental fallback for
  // a different location. If no account is assigned to the requested
  // location, only an explicitly global account may service that location.
  const fallbackCandidates = candidates.filter((account) => account.locationId === null)
  if (!currency) return globalDefault

  const currencyMatches = fallbackCandidates.filter(
    (account) => normalizeCurrencyCode(account.currency) === currency
  )
  if (currencyMatches.some((account) => account.id === globalDefault.id)) {
    return globalDefault
  }
  if (currencyMatches.length === 1) return currencyMatches[0]
  if (currencyMatches.length > 1) return null

  // Returning the one explicit default preserves the resolver's precise
  // unsupported-currency error; it will never be an arbitrary account.
  return globalDefault
}

/**
 * Resolve the chargeable Ryft account without requiring browser checkout
 * configuration. Server-side/off-session charges and display-only previews
 * must use this route so they agree on the exact location/global account.
 */
export async function resolveRyftPaymentAccountRoute(input: {
  studioId: string
  locationId?: string | null
  currency?: string | null
}): Promise<RyftPaymentAccountRoute> {
  const studio = await db.studio.findUnique({
    where: { id: input.studioId },
    select: {
      id: true,
      subdomain: true,
      paymentProvider: true,
      paymentAccounts: {
        where: { provider: PAYMENT_PROVIDER_RYFT },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      },
    },
  })
  if (!studio) throw new RyftPaymentRoutingError("Studio not found")
  if (resolvePaymentProviderForStudio(studio) !== PAYMENT_PROVIDER_RYFT) {
    throw new RyftPaymentRoutingError("Ryft is not selected for this studio")
  }

  const account = selectRyftPaymentAccount(studio.paymentAccounts, input)
  if (!account) {
    throw new RyftPaymentRoutingError(
      "This studio has not completed Ryft payment onboarding for the selected location"
    )
  }

  const requestedCurrency = input.currency
    ? normalizeCurrencyCode(input.currency)
    : normalizeCurrencyCode(account.currency)
  if (normalizeCurrencyCode(account.currency) !== requestedCurrency) {
    throw new RyftPaymentRoutingError(
      `The selected Ryft account cannot accept ${requestedCurrency.toUpperCase()} payments`
    )
  }

  return {
    provider: PAYMENT_PROVIDER_RYFT,
    paymentAccountId: account.id,
    accountScopeId: account.providerAccountId,
    providerAccountId: account.providerAccountId,
    locationId: account.locationId,
    currency: requestedCurrency,
    country: account.country,
    label: account.label,
  }
}

/**
 * Browser checkout route. This deliberately adds the public SDK key only
 * after the financial account route has been resolved.
 */
export async function resolveRyftPaymentRoute(input: {
  studioId: string
  locationId?: string | null
  currency?: string | null
}): Promise<RyftPaymentRoute> {
  const accountRoute = await resolveRyftPaymentAccountRoute(input)
  const publicConfig = getRyftPublicConfig()
  if (!publicConfig.enabled || !publicConfig.publicKey) {
    throw new RyftPaymentRoutingError("Ryft client payments are not configured")
  }

  return {
    ...accountRoute,
    publicKey: publicConfig.publicKey,
  }
}

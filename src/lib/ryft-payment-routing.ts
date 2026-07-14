import type { PaymentAccount } from "@prisma/client"
import { normalizeCurrencyCode } from "./currency-minor-units"
import { db } from "./db"
import { resolvePaymentProviderForStudio } from "./payments/config"
import { PAYMENT_PROVIDER_RYFT } from "./payments/provider"
import { getRyftPublicConfig } from "./ryft/config"

export type RyftPaymentRoute = {
  provider: "RYFT"
  paymentAccountId: string
  accountScopeId: string
  providerAccountId: string
  locationId: string | null
  currency: string
  country: string | null
  label: string
  publicKey: string
}

export class RyftPaymentRoutingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RyftPaymentRoutingError"
  }
}

function enabledAccount(account: PaymentAccount) {
  return (
    account.provider === PAYMENT_PROVIDER_RYFT &&
    account.status === "ACTIVE" &&
    account.chargesEnabled &&
    account.payoutsEnabled &&
    account.onboardingComplete &&
    account.disabledAt === null &&
    /^ac_/i.test(account.providerAccountId)
  )
}

export function selectRyftPaymentAccount(
  accounts: readonly PaymentAccount[],
  input: { locationId?: string | null; currency?: string | null }
) {
  const currency = input.currency ? normalizeCurrencyCode(input.currency) : null
  const candidates = accounts.filter(enabledAccount)
  const locationAccounts = input.locationId
    ? accounts.filter((account) => account.locationId === input.locationId)
    : []
  const locationMatch = input.locationId
    ? candidates.find(
        (account) =>
          account.locationId === input.locationId &&
          (!currency || normalizeCurrencyCode(account.currency) === currency)
      ) || candidates.find((account) => account.locationId === input.locationId)
    : null
  if (locationMatch) return locationMatch
  // If the location was explicitly assigned an account, a restricted or
  // mismatched assignment is a hard stop. Do not route its money through a
  // different legal entity just because the currency happens to match.
  if (locationAccounts.length > 0) return null

  const currencyMatch = currency
    ? candidates.find(
        (account) =>
          normalizeCurrencyCode(account.currency) === currency && account.isDefault
      ) || candidates.find((account) => normalizeCurrencyCode(account.currency) === currency)
    : null
  if (currencyMatch) return currencyMatch

  return candidates.find((account) => account.isDefault) || candidates[0] || null
}

export async function resolveRyftPaymentRoute(input: {
  studioId: string
  locationId?: string | null
  currency?: string | null
}): Promise<RyftPaymentRoute> {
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

  const publicConfig = getRyftPublicConfig()
  if (!publicConfig.enabled || !publicConfig.publicKey) {
    throw new RyftPaymentRoutingError("Ryft client payments are not configured")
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
    publicKey: publicConfig.publicKey,
  }
}

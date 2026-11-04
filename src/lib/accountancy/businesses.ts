import { normalizeCurrencyCode } from "../currency-minor-units"

// A studio can trade as more than one business. Reformed is two: a sole trader in Enniskillen
// (Northern Ireland, pounds, UK VAT) and a limited company in Donegal Town (Ireland, euro, Irish
// VAT). Each files its own accounts, so each needs its own statement ("dual statements").
//
// CURRENT keeps each currency in its own payment account, so a business is the money taken in
// one currency, named after the payment account that takes it. Kept free of the database so the
// rules can be checked by scripts/tests/accountancy-businesses-logic.ts.

export type AccountingBusiness = {
  /** Stable key used in links and files: the lower-case currency code, e.g. "gbp". */
  key: string
  currency: string
  /** The business name the accountant knows, e.g. "Shapecrest - Donegal Town". */
  name: string
  /** "UK" for sterling, "IE" for euro, otherwise null. Decides which VAT rules apply. */
  vatCountry: "UK" | "IE" | null
  locationIds: string[]
  locationNames: string[]
}

export type BusinessPaymentAccount = {
  currency: string
  label: string
  businessName: string | null
  isDefault: boolean
  disabledAt: Date | null
  status: string
  createdAt: Date
  locationId: string | null
}

export type BusinessLocation = { id: string; name: string }

export function vatCountryForCurrency(currency: string): AccountingBusiness["vatCountry"] {
  const code = normalizeCurrencyCode(currency)
  if (code === "gbp") return "UK"
  if (code === "eur") return "IE"
  return null
}

const CURRENCY_WORDS: Record<string, string> = { gbp: "sterling", eur: "euro", usd: "US dollar" }

function cleanName(value: string | null | undefined) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim()
  return text.length > 0 ? text : null
}

/**
 * One business per currency the studio takes money in. Named after its live payment account
 * (the business name Stripe holds, else the account's label), then its locations, then the studio.
 * Currencies that only appear in payments (e.g. an old system's sales) are passed in `extraCurrencies`.
 */
export function buildStudioBusinesses(input: {
  studioName: string
  accounts: readonly BusinessPaymentAccount[]
  locations: readonly BusinessLocation[]
  extraCurrencies?: readonly string[]
}): AccountingBusiness[] {
  const locationName = new Map(input.locations.map((location) => [location.id, location.name]))
  const byCurrency = new Map<string, BusinessPaymentAccount[]>()
  for (const account of input.accounts) {
    const code = normalizeCurrencyCode(account.currency)
    byCurrency.set(code, [...(byCurrency.get(code) ?? []), account])
  }
  for (const extra of input.extraCurrencies ?? []) {
    const code = normalizeCurrencyCode(extra)
    if (!byCurrency.has(code)) byCurrency.set(code, [])
  }

  const businesses: AccountingBusiness[] = []
  for (const [currency, accounts] of byCurrency) {
    // Live accounts first, then the default one, then the newest: the name the studio uses today.
    const ranked = [...accounts].sort(
      (a, b) =>
        Number(a.disabledAt !== null || a.status === "DISABLED") - Number(b.disabledAt !== null || b.status === "DISABLED") ||
        Number(b.isDefault) - Number(a.isDefault) ||
        b.createdAt.getTime() - a.createdAt.getTime()
    )
    const locationIds = [...new Set(accounts.map((account) => account.locationId).filter((id): id is string => Boolean(id)))]
    const locationNames = locationIds.map((id) => locationName.get(id)).filter((name): name is string => Boolean(name))
    const named =
      ranked.map((account) => cleanName(account.businessName) ?? cleanName(account.label)).find(Boolean) ??
      (locationNames.length > 0 ? `${input.studioName} - ${locationNames.join(" & ")}` : null) ??
      `${input.studioName} (${CURRENCY_WORDS[currency] ?? currency.toUpperCase()})`
    businesses.push({ key: currency, currency, name: named, vatCountry: vatCountryForCurrency(currency), locationIds, locationNames })
  }
  // Sterling before euro before the rest, so Reformed reads Enniskillen then Donegal Town as before.
  const order = ["gbp", "eur"]
  return businesses.sort(
    (a, b) =>
      (order.indexOf(a.currency) === -1 ? 99 : order.indexOf(a.currency)) - (order.indexOf(b.currency) === -1 ? 99 : order.indexOf(b.currency)) ||
      a.currency.localeCompare(b.currency)
  )
}

export function businessFileSlug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "business"
}

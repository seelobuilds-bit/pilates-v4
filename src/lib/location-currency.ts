function normalizeCurrencyCode(value: string | null | undefined, fallback = "usd") {
  const normalized = String(value || "").trim().toLowerCase()
  return /^[a-z]{3}$/.test(normalized) ? normalized : fallback
}

export type LocationCurrencyHint = {
  name?: string | null
  city?: string | null
  state?: string | null
  zipCode?: string | null
  timezone?: string | null
}

/**
 * The currency of the payment account a location's checkout charges through: the first active
 * account for that location, with accounts ordered default first, then oldest (as checkout loads them).
 */
export function locationPaymentAccountCurrency(
  accounts: readonly { locationId: string | null; currency: string; disabledAt: Date | null; status: string }[],
  locationId: string
) {
  return (
    accounts.find(
      (account) => account.locationId === locationId && account.disabledAt === null && account.status !== "DISABLED"
    )?.currency || null
  )
}

export function inferLocationCurrency(location: LocationCurrencyHint, fallbackCurrency = "usd") {
  const fallback = normalizeCurrencyCode(fallbackCurrency)
  const timezone = String(location.timezone || "").trim()
  const searchableLocationText = [
    location.name,
    location.city,
    location.state,
    location.zipCode,
  ]
    .map((value) => String(value || "").toLowerCase())
    .join(" ")

  if (timezone === "Europe/Dublin" || /\bdonegal\b|\bireland\b|\bco\.\s*donegal\b/.test(searchableLocationText)) {
    return "eur"
  }

  if (timezone === "Europe/London" || /\bbt\d{1,2}\b|\bnorthern ireland\b|\benniskillen\b/.test(searchableLocationText)) {
    return "gbp"
  }

  return fallback
}


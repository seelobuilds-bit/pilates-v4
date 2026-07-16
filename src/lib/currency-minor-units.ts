export const ZERO_DECIMAL_CURRENCY_CODES = [
  "bif",
  "clp",
  "djf",
  "gnf",
  "jpy",
  "kmf",
  "krw",
  "mga",
  "pyg",
  "rwf",
  "ugx",
  "vnd",
  "vuv",
  "xaf",
  "xof",
  "xpf",
] as const

const ZERO_DECIMAL_CURRENCIES = new Set<string>(ZERO_DECIMAL_CURRENCY_CODES)

export function normalizeCurrencyCode(value: string | null | undefined) {
  return (value || "usd").trim().toLowerCase()
}

export function getCurrencyMinorUnitMultiplier(currency: string | null | undefined) {
  return ZERO_DECIMAL_CURRENCIES.has(normalizeCurrencyCode(currency)) ? 1 : 100
}

export function toMinorCurrencyAmount(amountInMajorUnits: number, currency: string | null | undefined) {
  return Math.round(amountInMajorUnits * getCurrencyMinorUnitMultiplier(currency))
}

export function toMajorCurrencyAmount(amountInMinorUnits: number, currency: string | null | undefined) {
  return amountInMinorUnits / getCurrencyMinorUnitMultiplier(currency)
}

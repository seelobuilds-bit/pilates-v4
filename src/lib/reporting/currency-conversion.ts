import { normalizeCurrencyCode } from "../currency-minor-units"

const RATES_TO_GBP: Record<string, number> = {
  gbp: 1,
  eur: 0.85,
  usd: 0.79,
}

export type RevenueCurrencyBreakdown = {
  currency: string
  amount: number
}

export function convertReportCurrency(amount: number, fromCurrency: string | null | undefined, toCurrency: string | null | undefined) {
  const from = normalizeCurrencyCode(fromCurrency)
  const to = normalizeCurrencyCode(toCurrency)
  if (from === to) return amount

  const fromRate = RATES_TO_GBP[from]
  const toRate = RATES_TO_GBP[to]
  if (!fromRate || !toRate) return amount

  return (amount * fromRate) / toRate
}

export function roundReportCurrency(amount: number) {
  return Number(amount.toFixed(2))
}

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

/**
 * Round chart buckets to currency precision without letting the displayed
 * bucket sum drift from the rounded aggregate. Revenue is non-negative, so a
 * largest-remainder allocation can distribute the aggregate's remaining cents
 * deterministically across the buckets with the largest fractional cents.
 */
export function roundReportCurrencyBucketsToAggregate(values: number[]) {
  if (values.length === 0) return []

  const exactMinor = values.map((value) => Math.max(0, value) * 100)
  const roundedMinor = exactMinor.map((value) => Math.floor(value + 1e-9))
  const targetMinor = Math.round(
    exactMinor.reduce((sum, value) => sum + value, 0)
  )
  let remainingMinor =
    targetMinor - roundedMinor.reduce((sum, value) => sum + value, 0)

  const allocationOrder = exactMinor
    .map((value, index) => ({
      index,
      remainder: value - roundedMinor[index],
    }))
    .sort(
      (left, right) =>
        right.remainder - left.remainder || left.index - right.index
    )

  for (
    let index = 0;
    index < allocationOrder.length && remainingMinor > 0;
    index += 1
  ) {
    roundedMinor[allocationOrder[index].index] += 1
    remainingMinor -= 1
  }

  return roundedMinor.map((value) => value / 100)
}

import type { AccountancyBusinessMonth, IncomeSourceKey } from "./month-summary"

// Adds up a business's months (this year so far, a VAT period) for the Overview and VAT tabs.
// No database here, so the pages can use it too. Money in two currencies is never added up.

export type BusinessPeriodTotals = {
  businessKey: string
  currency: string
  months: string[]
  salesVatRatePercent: number | null
  income: {
    sources: Array<{ key: IncomeSourceKey; label: string; netMinor: number }>
    salesMinor: number
    refundsMinor: number
    netMinor: number
    vatMinor: number | null
  }
  costs: {
    byCategory: Array<{ category: string; label: string; grossMinor: number; vatMinor: number }>
    grossMinor: number
    vatMinor: number
    wagesMinor: number
  }
  profitMinor: number
  vatToPayMinor: number | null
}

/** One business's months added together. Throws if the months belong to different currencies. */
export function combineBusinessMonths(rows: readonly AccountancyBusinessMonth[]): BusinessPeriodTotals | null {
  if (rows.length === 0) return null
  const { businessKey, currency } = rows[0]
  if (rows.some((row) => row.currency !== currency || row.businessKey !== businessKey)) {
    throw new Error("Months from different businesses or currencies can't be added together.")
  }
  const sources = new Map<IncomeSourceKey, { label: string; netMinor: number }>()
  const categories = new Map<string, { label: string; grossMinor: number; vatMinor: number }>()
  const totals: BusinessPeriodTotals = {
    businessKey,
    currency,
    months: rows.map((row) => row.month),
    salesVatRatePercent: rows[rows.length - 1].salesVatRatePercent ?? null,
    income: { sources: [], salesMinor: 0, refundsMinor: 0, netMinor: 0, vatMinor: 0 },
    costs: { byCategory: [], grossMinor: 0, vatMinor: 0, wagesMinor: 0 },
    profitMinor: 0,
    vatToPayMinor: 0,
  }
  const sourceOrder: IncomeSourceKey[] = []
  for (const row of rows) {
    for (const source of row.income.sources) {
      const entry = sources.get(source.key)
      if (entry) entry.netMinor += source.netMinor
      else {
        sources.set(source.key, { label: source.label, netMinor: source.netMinor })
        sourceOrder.push(source.key)
      }
    }
    for (const category of row.costs.byCategory) {
      const entry = categories.get(category.category) ?? { label: category.label, grossMinor: 0, vatMinor: 0 }
      entry.grossMinor += category.grossMinor
      entry.vatMinor += category.vatMinor
      categories.set(category.category, entry)
    }
    totals.income.salesMinor += row.income.salesMinor
    totals.income.refundsMinor += row.income.refundsMinor
    totals.income.netMinor += row.income.netMinor
    totals.income.vatMinor = totals.income.vatMinor === null || row.income.vatMinor === null ? null : totals.income.vatMinor + row.income.vatMinor
    totals.costs.grossMinor += row.costs.grossMinor
    totals.costs.vatMinor += row.costs.vatMinor
    totals.costs.wagesMinor += row.costs.wagesMinor
    totals.profitMinor += row.profitMinor
    totals.vatToPayMinor = totals.vatToPayMinor === null || row.vatToPayMinor === null ? null : totals.vatToPayMinor + row.vatToPayMinor
  }
  totals.income.sources = sourceOrder.map((key) => ({ key, label: sources.get(key)!.label, netMinor: sources.get(key)!.netMinor }))
  totals.costs.byCategory = [...categories.entries()]
    .map(([category, entry]) => ({ category, ...entry }))
    .sort((a, b) => b.grossMinor - a.grossMinor || a.label.localeCompare(b.label))
  return totals
}

/** Each source's share of the period's income, in whole percent (sources that lost money show 0). */
export function sourceShares(sources: ReadonlyArray<{ netMinor: number }>) {
  const positive = sources.reduce((sum, source) => sum + Math.max(0, source.netMinor), 0)
  return sources.map((source) => (positive > 0 ? Math.round((Math.max(0, source.netMinor) / positive) * 100) : 0))
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export type VatPeriod = { key: string; label: string; months: string[] }

/**
 * VAT periods for one year. Ireland files every two months (Jan–Feb, Mar–Apr, …); the UK files
 * every three months (Jan–Mar, Apr–Jun, …). Businesses filing on other dates should check with
 * their accountant.
 */
export function vatPeriodsForYear(vatCountry: "UK" | "IE" | null, year: number): VatPeriod[] {
  const length = vatCountry === "IE" ? 2 : 3
  const periods: VatPeriod[] = []
  for (let first = 0; first < 12; first += length) {
    const months = Array.from({ length }, (_, offset) => `${year}-${String(first + offset + 1).padStart(2, "0")}`)
    periods.push({ key: `${year}-${months[0].slice(5)}`, label: `${MONTH_SHORT[first]}–${MONTH_SHORT[first + length - 1]} ${year}`, months })
  }
  return periods
}

export type VatLine = {
  key: string
  label: string
  /** True when the period isn't over yet (it runs past this month). */
  partial: boolean
  totals: BusinessPeriodTotals
}

/**
 * One business's VAT lines for a year: a line per month, or a line per VAT period (two months
 * in Ireland, three in the UK). Periods with no months yet are left out.
 */
export function vatLinesForYear(
  rows: readonly AccountancyBusinessMonth[],
  input: { vatCountry: "UK" | "IE" | null; year: number; byPeriod: boolean }
): VatLine[] {
  const byMonth = new Map(rows.map((row) => [row.month, row]))
  if (!input.byPeriod) {
    return [...rows]
      .filter((row) => row.month.startsWith(`${input.year}-`))
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((row) => ({
        key: row.month,
        label: `${MONTH_SHORT[Number(row.month.slice(5, 7)) - 1]} ${row.month.slice(0, 4)}`,
        partial: false,
        totals: combineBusinessMonths([row])!,
      }))
  }
  const lines: VatLine[] = []
  for (const period of vatPeriodsForYear(input.vatCountry, input.year)) {
    const present = period.months.map((month) => byMonth.get(month)).filter((row): row is AccountancyBusinessMonth => Boolean(row))
    if (present.length === 0) continue
    lines.push({ key: period.key, label: period.label, partial: present.length < period.months.length, totals: combineBusinessMonths(present)! })
  }
  return lines
}

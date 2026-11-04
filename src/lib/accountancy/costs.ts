import { vatInsideGross } from "./money"

// Regular costs (rent, rates, direct debits, standing orders) and the costs a studio has paid.
// Kept free of the database; scripts/tests/accountancy-costs-logic.ts checks the dates and sums.
//
// Dates here are date-only values ("YYYY-MM-DD", or a Date at midnight UTC as Prisma returns a
// @db.Date column). A regular cost counts as a cost of each month it falls due in, unless a paid
// cost linked to it covers that payment ("Mark as paid / change amount").

export type CostFrequency = "WEEKLY" | "FORTNIGHTLY" | "FOUR_WEEKLY" | "MONTHLY" | "QUARTERLY" | "YEARLY"

export type RegularCostLike = {
  id: string
  name: string
  payee?: string | null
  category: string
  method: string
  amountMinor: number
  currency: string
  vatRatePercent: number | null
  frequency: CostFrequency | string
  startDate: Date | string
  endDate: Date | string | null
  isActive: boolean
  locationId?: string | null
}

export type PaidCostLike = {
  id: string
  date: Date | string
  amountMinor: number
  vatMinor: number | null
  vatRatePercent: number | null
  currency: string
  category: string
  recurringCostId: string | null
}

export type CostOccurrence<C extends RegularCostLike = RegularCostLike> = {
  cost: C
  /** YYYY-MM-DD */
  date: string
  grossMinor: number
  vatMinor: number
  /** The paid cost that covers this payment, when one has been recorded. */
  coveredByExpenseId: string | null
}

const DAY_MS = 86_400_000
const DAY_STEPS: Record<string, number> = { WEEKLY: 7, FORTNIGHTLY: 14, FOUR_WEEKLY: 28 }
const MONTH_STEPS: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 }
/** A weekly-type payment counts as paid by a linked cost dated up to this many days either side. */
export const WEEKLY_MATCH_DAYS = 3

export function isoDay(value: Date | string): string {
  return typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10)
}

function dayNumber(iso: string) {
  return Math.round(Date.parse(`${iso}T00:00:00.000Z`) / DAY_MS)
}

function isoFromDayNumber(day: number) {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

export function addDays(iso: string, days: number) {
  return isoFromDayNumber(dayNumber(iso) + days)
}

function daysInMonth(year: number, month1: number) {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate()
}

/** First and last day of a YYYY-MM month. */
export function monthBounds(month: string) {
  const year = Number(month.slice(0, 4))
  const month1 = Number(month.slice(5, 7))
  return { first: `${month}-01`, last: `${month}-${String(daysInMonth(year, month1)).padStart(2, "0")}` }
}

/** True for frequencies matched by month (monthly, every three months, yearly). */
export function isMonthlyOrLonger(frequency: string) {
  return frequency in MONTH_STEPS
}

/** The last date a regular cost can fall due, or null when it has no end. Stopped with no end date = never. */
function lastDay(cost: RegularCostLike): string | null | "never" {
  if (cost.endDate) return isoDay(cost.endDate)
  return cost.isActive ? null : "never"
}

/**
 * Every date a regular cost falls due between `from` and `to` (both included).
 * Monthly-type costs keep their day of the month; on the 29th-31st they fall on the last day
 * of shorter months. Weekly-type costs repeat every 7, 14 or 28 days from the first payment.
 */
export function regularCostDates(cost: RegularCostLike, from: string, to: string): string[] {
  const start = isoDay(cost.startDate)
  const ends = lastDay(cost)
  if (ends === "never") return []
  const end = ends && ends < to ? ends : to
  const begin = start > from ? start : from
  if (begin > end) return []
  const dates: string[] = []

  const dayStep = DAY_STEPS[cost.frequency]
  if (dayStep) {
    const startDay = dayNumber(start)
    const offset = dayNumber(begin) - startDay
    let n = Math.max(0, Math.ceil(offset / dayStep))
    for (;;) {
      const iso = isoFromDayNumber(startDay + n * dayStep)
      if (iso > end) break
      dates.push(iso)
      n += 1
    }
    return dates
  }

  const monthStep = MONTH_STEPS[cost.frequency] ?? 1
  const startYear = Number(start.slice(0, 4))
  const startMonth0 = Number(start.slice(5, 7)) - 1
  const startDate = Number(start.slice(8, 10))
  const beginIndex = Number(begin.slice(0, 4)) * 12 + Number(begin.slice(5, 7)) - 1
  let n = Math.max(0, Math.floor((beginIndex - (startYear * 12 + startMonth0)) / monthStep))
  for (;;) {
    const total = startMonth0 + n * monthStep
    const year = startYear + Math.floor(total / 12)
    const month1 = (total % 12) + 1
    const day = Math.min(startDate, daysInMonth(year, month1))
    const iso = `${year}-${String(month1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
    if (iso > end) break
    if (iso >= begin) dates.push(iso)
    n += 1
  }
  return dates
}

/**
 * The paid cost that covers one payment of a regular cost: a cost linked to it in the same
 * month (monthly or longer), or dated within 3 days of the payment (weekly, fortnightly,
 * four-weekly). Null when nothing covers it, so the regular cost counts by itself.
 */
export function findCoveringExpense<E extends PaidCostLike>(cost: RegularCostLike, date: string, expenses: readonly E[]): E | null {
  const linked = expenses.filter((expense) => expense.recurringCostId === cost.id)
  if (isMonthlyOrLonger(cost.frequency)) {
    return linked.find((expense) => isoDay(expense.date).slice(0, 7) === date.slice(0, 7)) ?? null
  }
  const target = dayNumber(date)
  let best: E | null = null
  for (const expense of linked) {
    const gap = Math.abs(dayNumber(isoDay(expense.date)) - target)
    if (gap > WEEKLY_MATCH_DAYS) continue
    if (!best || gap < Math.abs(dayNumber(isoDay(best.date)) - target)) best = expense
  }
  return best
}

/** VAT inside a cost: the amount written on the receipt when known, else worked out from the rate. */
export function costVatMinor(cost: { amountMinor: number; vatMinor?: number | null; vatRatePercent: number | null }) {
  if (cost.vatMinor != null && Number.isFinite(cost.vatMinor)) return Math.round(cost.vatMinor)
  return vatInsideGross(cost.amountMinor, cost.vatRatePercent)
}

/** Every payment of every regular cost between two dates, with what covers it. Sorted by date. */
export function expandRegularCosts<C extends RegularCostLike>(input: {
  costs: readonly C[]
  expenses: readonly PaidCostLike[]
  from: string
  to: string
}): Array<CostOccurrence<C>> {
  const occurrences: Array<CostOccurrence<C>> = []
  for (const cost of input.costs) {
    for (const date of regularCostDates(cost, input.from, input.to)) {
      occurrences.push({
        cost,
        date,
        grossMinor: cost.amountMinor,
        vatMinor: vatInsideGross(cost.amountMinor, cost.vatRatePercent),
        coveredByExpenseId: findCoveringExpense(cost, date, input.expenses)?.id ?? null,
      })
    }
  }
  return occurrences.sort((a, b) => a.date.localeCompare(b.date) || a.cost.name.localeCompare(b.cost.name))
}

/** Regular costs due in the next `days` days from `from` (today included) that are not yet marked paid. */
export function upcomingRegularCosts<C extends RegularCostLike>(input: {
  costs: readonly C[]
  expenses: readonly PaidCostLike[]
  from: string
  days?: number
}): Array<CostOccurrence<C>> {
  const days = input.days ?? 30
  return expandRegularCosts({ costs: input.costs, expenses: input.expenses, from: input.from, to: addDays(input.from, days - 1) }).filter(
    (occurrence) => occurrence.coveredByExpenseId === null
  )
}

/** The next date a regular cost falls due on or after `from`, or null when it has ended. */
export function nextDueDate(cost: RegularCostLike, from: string): string | null {
  // Yearly is the longest gap, so a year and a bit always finds the next one.
  return regularCostDates(cost, from, addDays(from, 370))[0] ?? null
}

export type CostMonthTotals = {
  currency: string
  /** YYYY-MM */
  month: string
  byCategory: Map<string, { grossMinor: number; vatMinor: number }>
  grossMinor: number
  vatMinor: number
}

/**
 * Costs per currency per month: paid costs dated in the month plus regular-cost payments due in
 * the month that nothing covers. Payments due after `countUpTo` (a future date) are left out, so
 * "this month so far" only holds what has fallen due. Keyed `${currency}|${month}`.
 */
export function costsByMonth(input: {
  months: readonly string[]
  costs: readonly RegularCostLike[]
  expenses: readonly PaidCostLike[]
  countUpTo?: string | null
}): Map<string, CostMonthTotals> {
  const result = new Map<string, CostMonthTotals>()
  if (input.months.length === 0) return result
  const wanted = new Set(input.months)
  const sorted = [...input.months].sort()
  const add = (currency: string, month: string, category: string, grossMinor: number, vatMinor: number) => {
    const code = currency.toLowerCase()
    const key = `${code}|${month}`
    const totals = result.get(key) ?? { currency: code, month, byCategory: new Map(), grossMinor: 0, vatMinor: 0 }
    const bucket = totals.byCategory.get(category) ?? { grossMinor: 0, vatMinor: 0 }
    bucket.grossMinor += grossMinor
    bucket.vatMinor += vatMinor
    totals.byCategory.set(category, bucket)
    totals.grossMinor += grossMinor
    totals.vatMinor += vatMinor
    result.set(key, totals)
  }

  for (const expense of input.expenses) {
    const month = isoDay(expense.date).slice(0, 7)
    if (!wanted.has(month)) continue
    add(expense.currency, month, expense.category, expense.amountMinor, costVatMinor(expense))
  }

  let to = monthBounds(sorted[sorted.length - 1]).last
  if (input.countUpTo && input.countUpTo < to) to = input.countUpTo
  const occurrences = expandRegularCosts({ costs: input.costs, expenses: input.expenses, from: monthBounds(sorted[0]).first, to })
  for (const occurrence of occurrences) {
    if (occurrence.coveredByExpenseId) continue
    const month = occurrence.date.slice(0, 7)
    if (!wanted.has(month)) continue
    add(occurrence.cost.currency, month, occurrence.cost.category, occurrence.grossMinor, occurrence.vatMinor)
  }
  return result
}

import { db } from "@/lib/db"
import { getDatePartsInTimeZone, resolveStudioTimeZone } from "@/lib/timezone"
import { accountantMonthOf, formatAccountantMonth, isAccountantMonth, shiftAccountantMonth } from "@/lib/reporting/accountant-export"
import type { AccountingBusiness, BusinessLocation } from "./businesses"
import { addDays, costVatMinor, expandRegularCosts, isoDay, monthBounds, nextDueDate, upcomingRegularCosts } from "./costs"
import type { CostCsvLine } from "./costs-csv"
import { loadStudioBusinesses } from "./load-businesses"

// Reads regular costs and paid costs for the Costs tab, the Overview's "Costs coming up" and the
// accountant's monthly pack. Writes happen in the API routes under /api/studio/accountancy/costs.

export type CostsContext = {
  studioName: string
  timeZone: string
  businesses: AccountingBusiness[]
  locations: BusinessLocation[]
  /** Today in the studio, YYYY-MM-DD. */
  today: string
  currentMonth: string
}

export async function loadCostsContext(studioId: string, now = new Date()): Promise<CostsContext> {
  const [studio, { studioName, businesses }, locations] = await Promise.all([
    db.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true } }),
    loadStudioBusinesses(studioId),
    db.location.findMany({ where: { studioId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ])
  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio?.timezone, country: studio?.country })
  return { studioName, timeZone, businesses, locations, today: getDatePartsInTimeZone(now, timeZone).date, currentMonth: accountantMonthOf(now, timeZone) }
}

const dayDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

function serializeRegularCost(cost: Awaited<ReturnType<typeof db.accountingRecurringCost.findMany>>[number]) {
  return {
    id: cost.id,
    name: cost.name,
    payee: cost.payee,
    category: cost.category,
    method: cost.method,
    amountMinor: cost.amountMinor,
    currency: cost.currency,
    vatRatePercent: cost.vatRatePercent,
    frequency: cost.frequency,
    startDate: isoDay(cost.startDate),
    endDate: cost.endDate ? isoDay(cost.endDate) : null,
    notes: cost.notes,
    isActive: cost.isActive,
    locationId: cost.locationId,
  }
}

export type RegularCostView = ReturnType<typeof serializeRegularCost> & { expenseCount: number; nextDate: string | null }

/** Everything the Costs tab shows for one month. */
export async function loadCostsMonth(studioId: string, requestedMonth: string | null, now = new Date()) {
  const context = await loadCostsContext(studioId, now)
  const month = requestedMonth && isAccountantMonth(requestedMonth) ? requestedMonth : context.currentMonth
  const { first, last } = monthBounds(month)

  const [costs, counts, expenses] = await Promise.all([
    db.accountingRecurringCost.findMany({ where: { studioId }, orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    db.accountingExpense.groupBy({ by: ["recurringCostId"], where: { studioId, recurringCostId: { not: null } }, _count: { _all: true } }),
    db.accountingExpense.findMany({
      // A few days either side so weekly costs marked paid near the month's edge still match.
      where: { studioId, date: { gte: dayDate(addDays(first, -7)), lte: dayDate(addDays(last, 7)) } },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      include: { recurringCost: { select: { name: true } }, receipt: { select: { fileName: true } } },
    }),
  ])

  const countByCost = new Map(counts.map((row) => [row.recurringCostId, row._count._all]))
  const occurrences = expandRegularCosts({ costs, expenses, from: first, to: last })
  const inMonth = expenses.filter((expense) => isoDay(expense.date).slice(0, 7) === month)

  const totals = new Map<string, { currency: string; grossMinor: number; vatMinor: number; dueLaterMinor: number }>()
  const bump = (currency: string, gross: number, vat: number, later = false) => {
    const entry = totals.get(currency) ?? { currency, grossMinor: 0, vatMinor: 0, dueLaterMinor: 0 }
    if (later) entry.dueLaterMinor += gross
    else {
      entry.grossMinor += gross
      entry.vatMinor += vat
    }
    totals.set(currency, entry)
  }
  for (const expense of inMonth) bump(expense.currency, expense.amountMinor, costVatMinor(expense))
  for (const occurrence of occurrences) {
    if (occurrence.coveredByExpenseId) continue
    bump(occurrence.cost.currency, occurrence.grossMinor, occurrence.vatMinor, occurrence.date > context.today)
  }

  const months: Array<{ value: string; label: string }> = []
  for (let cursor = shiftAccountantMonth(context.currentMonth, 1); months.length < 25; cursor = shiftAccountantMonth(cursor, -1)) {
    months.push({ value: cursor, label: formatAccountantMonth(cursor) })
  }
  if (!months.some((option) => option.value === month)) months.push({ value: month, label: formatAccountantMonth(month) })

  return {
    month,
    monthLabel: formatAccountantMonth(month),
    currentMonth: context.currentMonth,
    today: context.today,
    months,
    locations: context.locations,
    regularCosts: costs.map(
      (cost): RegularCostView => ({ ...serializeRegularCost(cost), expenseCount: countByCost.get(cost.id) ?? 0, nextDate: nextDueDate(cost, context.today) })
    ),
    occurrences: occurrences.map((occurrence) => ({
      costId: occurrence.cost.id,
      name: occurrence.cost.name,
      payee: occurrence.cost.payee,
      date: occurrence.date,
      currency: occurrence.cost.currency,
      amountMinor: occurrence.grossMinor,
      vatMinor: occurrence.vatMinor,
      coveredByExpenseId: occurrence.coveredByExpenseId,
      dueLater: occurrence.date > context.today,
    })),
    expenses: inMonth.map((expense) => ({
      id: expense.id,
      date: isoDay(expense.date),
      supplier: expense.supplier,
      description: expense.description,
      category: expense.category,
      method: expense.method,
      amountMinor: expense.amountMinor,
      vatMinor: costVatMinor(expense),
      vatAmountMinor: expense.vatMinor,
      vatRatePercent: expense.vatRatePercent,
      currency: expense.currency,
      notes: expense.notes,
      locationId: expense.locationId,
      recurringCostId: expense.recurringCostId,
      recurringCostName: expense.recurringCost?.name ?? null,
      receiptId: expense.receiptId,
      receiptFileName: expense.receipt?.fileName ?? null,
    })),
    totals: [...totals.values()],
  }
}

export type CostsMonthView = Awaited<ReturnType<typeof loadCostsMonth>>

/**
 * One month's costs as lines for the spreadsheet file: every paid cost, plus each regular cost
 * that fell due in the month (up to today) and was not marked as paid.
 */
export async function loadCostLinesForMonth(studioId: string, month: string, now = new Date()): Promise<CostCsvLine[]> {
  const view = await loadCostsMonth(studioId, month, now)
  const costsById = new Map(view.regularCosts.map((cost) => [cost.id, cost]))
  const lines: CostCsvLine[] = view.expenses.map((expense) => ({
    date: expense.date,
    currency: expense.currency,
    supplier: expense.supplier,
    category: expense.category,
    method: expense.method,
    amountMinor: expense.amountMinor,
    vatMinor: expense.vatMinor,
    regularCostName: expense.recurringCostName,
    receiptFileName: expense.receiptFileName,
  }))
  for (const occurrence of view.occurrences) {
    if (occurrence.coveredByExpenseId || occurrence.dueLater) continue
    const cost = costsById.get(occurrence.costId)
    if (!cost) continue
    lines.push({
      date: occurrence.date,
      currency: occurrence.currency,
      supplier: cost.payee || cost.name,
      category: cost.category,
      method: cost.method,
      amountMinor: occurrence.amountMinor,
      vatMinor: occurrence.vatMinor,
      regularCostName: cost.name,
      receiptFileName: null,
      fromRegularCost: true,
    })
  }
  return lines
}

/** Regular costs due in the next `days` days (today included) that are not marked paid yet. */
export async function loadUpcomingCosts(studioId: string, today: string, days = 30) {
  const [costs, expenses] = await Promise.all([
    db.accountingRecurringCost.findMany({ where: { studioId, OR: [{ isActive: true }, { endDate: { gte: dayDate(today) } }] } }),
    db.accountingExpense.findMany({
      where: { studioId, recurringCostId: { not: null }, date: { gte: dayDate(addDays(today, -40)), lte: dayDate(addDays(today, days + 7)) } },
      select: { id: true, date: true, amountMinor: true, vatMinor: true, vatRatePercent: true, currency: true, category: true, recurringCostId: true },
    }),
  ])
  return upcomingRegularCosts({ costs, expenses, from: today, days }).map((occurrence) => ({
    costId: occurrence.cost.id,
    name: occurrence.cost.name,
    payee: occurrence.cost.payee,
    date: occurrence.date,
    currency: occurrence.cost.currency,
    amountMinor: occurrence.grossMinor,
    method: occurrence.cost.method,
  }))
}

export type UpcomingCostView = Awaited<ReturnType<typeof loadUpcomingCosts>>[number]

/** A regular cost id from a request, checked against the studio and the cost's business. */
export async function checkRegularCostLink(studioId: string, value: unknown, currency: string) {
  if (value === undefined || value === null || value === "" || value === "none") return { ok: true as const, id: null }
  if (typeof value !== "string") return { ok: false as const, error: "That regular cost wasn't found." }
  const cost = await db.accountingRecurringCost.findFirst({ where: { id: value, studioId }, select: { currency: true } })
  if (!cost) return { ok: false as const, error: "That regular cost wasn't found." }
  if (cost.currency !== currency) return { ok: false as const, error: "That regular cost belongs to another business." }
  return { ok: true as const, id: value }
}

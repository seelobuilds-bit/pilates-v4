import { normalizeCurrencyCode } from "../currency-minor-units"
import {
  type AccountantExportPayment,
  accountantMonthOf,
  accountantRefundsFor,
  buildAccountantExport,
  isAccountantMonth,
  shiftAccountantMonth,
} from "../reporting/accountant-export"
import type { AccountingBusiness } from "./businesses"
import { type CostMonthTotals, type PaidCostLike, type RegularCostLike, costsByMonth } from "./costs"
import { COST_CATEGORY_LABELS, vatInsideGross } from "./money"
import type { AccountancyBusinessMonth, AccountancySummary, IncomeSourceKey } from "./month-summary"
import type { WageCostRow } from "./wages-costs"

// Profit, VAT and income by source for each business, month by month. Kept free of the database
// (month-summary.ts reads the rows); scripts/tests/accountancy-costs-logic.ts checks the maths.
// Sales are counted exactly as the accountant's monthly statement counts them.

export const INCOME_SOURCE_LABELS: Record<IncomeSourceKey, string> = {
  classes: "Classes",
  events: "Events",
  class_packs: "Class packs",
  memberships: "Memberships",
  gift_cards: "Gift cards",
  shop: "Shop",
  videos: "Videos",
  in_studio: "Taken in the studio",
  previous_system: "Previous booking system",
  other: "Other",
}

const SOURCE_ORDER = Object.keys(INCOME_SOURCE_LABELS) as IncomeSourceKey[]

const ORIGIN_SOURCES: Record<string, IncomeSourceKey> = {
  BOOKING: "classes",
  CREDIT_PURCHASE: "class_packs",
  MEMBERSHIP: "memberships",
  GIFT: "gift_cards",
  STORE: "shop",
  VAULT: "videos",
}

/** `isEvent`: a class booking for an event (retreat, workshop); see class-event-settings.ts. */
export type SummaryPayment = AccountantExportPayment & { origin: string; isEvent?: boolean }

/** Where a payment's money came from. Paid-in-the-studio and old-system sales come first. */
export function incomeSourceFor(payment: { origin: string; paidIntoKind: string; isEvent?: boolean }): IncomeSourceKey {
  if (payment.paidIntoKind === "in_studio") return "in_studio"
  if (payment.paidIntoKind === "previous_system") return "previous_system"
  if (payment.origin === "BOOKING" && payment.isEvent) return "events"
  return ORIGIN_SOURCES[payment.origin] ?? "other"
}

/** Every month from `from` to `to` (YYYY-MM, both included); empty when the range is not valid. */
export function monthsBetween(from: string, to: string, maxMonths = 36): string[] {
  if (!isAccountantMonth(from) || !isAccountantMonth(to) || from > to) return []
  const months: string[] = []
  for (let cursor = from; cursor <= to && months.length < maxMonths; cursor = shiftAccountantMonth(cursor, 1)) months.push(cursor)
  return months
}

export type IncomeMonth = {
  currency: string
  month: string
  sources: Map<IncomeSourceKey, number>
  salesMinor: number
  refundsMinor: number
  netMinor: number
}

/**
 * The months (in the studio's time zone) a payment touches: the month it was paid and each
 * month money went back. Lets the summary hand each month only its own payments, instead of
 * running every payment through every month.
 */
export function paymentMonths(payment: AccountantExportPayment, timeZone: string): Set<string> {
  const months = new Set([accountantMonthOf(payment.settledAt ?? payment.createdAt, timeZone)])
  for (const refund of accountantRefundsFor(payment)) months.add(accountantMonthOf(refund.at, timeZone))
  return months
}

/** Sales and refunds per currency per month (keyed `${currency}|${month}`), split by source. */
export function incomeByMonth(input: { months: readonly string[]; timeZone: string; payments: readonly SummaryPayment[] }) {
  const byId = new Map(input.payments.map((payment) => [payment.id, payment]))
  const perMonth = new Map<string, SummaryPayment[]>(input.months.map((month) => [month, []]))
  for (const payment of input.payments) {
    for (const month of paymentMonths(payment, input.timeZone)) perMonth.get(month)?.push(payment)
  }
  const result = new Map<string, IncomeMonth>()
  for (const month of input.months) {
    const payments = perMonth.get(month) ?? []
    if (payments.length === 0) continue
    const report = buildAccountantExport({ month, timeZone: input.timeZone, payments })
    for (const event of report.events) {
      const key = `${event.currency}|${month}`
      const totals = result.get(key) ?? { currency: event.currency, month, sources: new Map(), salesMinor: 0, refundsMinor: 0, netMinor: 0 }
      const payment = byId.get(event.paymentId)
      const source = incomeSourceFor({ origin: payment?.origin ?? "", isEvent: payment?.isEvent, paidIntoKind: event.paidIntoKind })
      totals.sources.set(source, (totals.sources.get(source) ?? 0) + event.amountMinor)
      if (event.kind === "Sale") totals.salesMinor += event.amountMinor
      else totals.refundsMinor += -event.amountMinor
      totals.netMinor += event.amountMinor
      result.set(key, totals)
    }
  }
  return result
}

/**
 * Profit and VAT to pay for one business. With a sales VAT rate the business is VAT registered:
 * profit leaves out the VAT on sales (it is owed) and the VAT on costs (it is claimed back).
 * Without one, every cost is counted in full and there is no VAT to pay.
 */
export function profitAndVat(input: { netSalesMinor: number; salesVatRatePercent: number | null; costsGrossMinor: number; costsVatMinor: number }) {
  if (input.salesVatRatePercent == null) {
    return { salesVatMinor: null, profitMinor: input.netSalesMinor - input.costsGrossMinor, vatToPayMinor: null }
  }
  const salesVatMinor = vatInsideGross(input.netSalesMinor, input.salesVatRatePercent)
  return {
    salesVatMinor,
    profitMinor: input.netSalesMinor - salesVatMinor - (input.costsGrossMinor - input.costsVatMinor),
    vatToPayMinor: salesVatMinor - input.costsVatMinor,
  }
}

function categoryLabel(category: string) {
  return (COST_CATEGORY_LABELS as Record<string, string>)[category] ?? category
}

/** One row per business per month. Each business only ever gets money in its own currency. */
export function buildSummaryRows(input: {
  businesses: readonly AccountingBusiness[]
  months: readonly string[]
  income: ReadonlyMap<string, IncomeMonth>
  costs: ReadonlyMap<string, CostMonthTotals>
  wages: readonly WageCostRow[]
  vatRates: Readonly<Record<string, number | null | undefined>>
}): AccountancyBusinessMonth[] {
  const rows: AccountancyBusinessMonth[] = []
  for (const business of input.businesses) {
    const currency = normalizeCurrencyCode(business.currency)
    const rate = input.vatRates[currency]
    const salesVatRatePercent = typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? rate : null
    for (const month of input.months) {
      const key = `${currency}|${month}`
      const income = input.income.get(key)
      const cost = input.costs.get(key)
      const wagesMinor = input.wages
        .filter((row) => row.month === month && normalizeCurrencyCode(row.currency) === currency)
        .reduce((sum, row) => sum + row.totalMinor, 0)

      const byCategory = new Map(cost?.byCategory ?? [])
      if (wagesMinor !== 0) {
        const bucket = byCategory.get("WAGES") ?? { grossMinor: 0, vatMinor: 0 }
        byCategory.set("WAGES", { grossMinor: bucket.grossMinor + wagesMinor, vatMinor: bucket.vatMinor })
      }
      const costsGrossMinor = (cost?.grossMinor ?? 0) + wagesMinor
      const costsVatMinor = cost?.vatMinor ?? 0
      const netSalesMinor = income?.netMinor ?? 0
      const maths = profitAndVat({ netSalesMinor, salesVatRatePercent, costsGrossMinor, costsVatMinor })

      rows.push({
        businessKey: business.key,
        currency,
        month,
        salesVatRatePercent,
        income: {
          sources: SOURCE_ORDER.filter((source) => income?.sources.has(source)).map((source) => ({
            key: source,
            label: INCOME_SOURCE_LABELS[source],
            netMinor: income?.sources.get(source) ?? 0,
          })),
          salesMinor: income?.salesMinor ?? 0,
          refundsMinor: income?.refundsMinor ?? 0,
          netMinor: netSalesMinor,
          vatMinor: maths.salesVatMinor,
        },
        costs: {
          byCategory: [...byCategory.entries()]
            .map(([category, totals]) => ({ category, label: categoryLabel(category), grossMinor: totals.grossMinor, vatMinor: totals.vatMinor }))
            .sort((a, b) => b.grossMinor - a.grossMinor || a.label.localeCompare(b.label)),
          grossMinor: costsGrossMinor,
          vatMinor: costsVatMinor,
          wagesMinor,
        },
        profitMinor: maths.profitMinor,
        vatToPayMinor: maths.vatToPayMinor,
      })
    }
  }
  return rows
}

/** Everything the summary needs, already read from the database. */
export function buildAccountancySummary(input: {
  businesses: AccountingBusiness[]
  months: string[]
  timeZone: string
  payments: readonly SummaryPayment[]
  costs: readonly RegularCostLike[]
  expenses: readonly PaidCostLike[]
  wages: readonly WageCostRow[]
  vatRates: Readonly<Record<string, number | null | undefined>>
  /** Today in the studio (YYYY-MM-DD): regular costs due later are not counted yet. */
  today?: string | null
}): AccountancySummary {
  const income = incomeByMonth({ months: input.months, timeZone: input.timeZone, payments: input.payments })
  const costs = costsByMonth({ months: input.months, costs: input.costs, expenses: input.expenses, countUpTo: input.today ?? null })
  return {
    businesses: input.businesses,
    months: input.months,
    rows: buildSummaryRows({ businesses: input.businesses, months: input.months, income, costs, wages: input.wages, vatRates: input.vatRates }),
  }
}

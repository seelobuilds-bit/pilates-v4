import { normalizeCurrencyCode } from "../currency-minor-units"
import {
  type AccountantExport,
  type AccountantExportCurrencyTotals,
  type AccountantExportEvent,
  type AccountantExportPayment,
  accountantMonthOf,
  accountantRefundsFor,
  accountantTransactionCsvRows,
  buildAccountantExport,
  formatAccountantMonth,
  formatMinorAsDecimal,
  isAccountantMonth,
  shiftAccountantMonth,
} from "./accountant-export"

// Yearly sales report for the accountant: 12 months in a row from a month the owner picks
// (accountants' years differ), built from the same monthly statements so every month and the
// year's VAT match the monthly figures to the cent. Months that have not started yet are left
// out. Kept free of the database; scripts/tests/accountant-year-report-logic.ts checks it.

export const ACCOUNTANT_YEAR_MONTHS = 12

export type AccountantYearMonthRow = {
  month: string
  monthLabel: string
  sales: { count: number; minor: number }
  refunds: { count: number; minor: number }
  netMinor: number
  inStudio: { count: number; minor: number }
  vat: { ratePercent: number; minor: number; exVatMinor: number } | null
}

export type AccountantYearCurrency = {
  currency: string
  months: AccountantYearMonthRow[]
  /** VAT here is the sum of each month's VAT, so it matches the monthly statements. */
  total: Omit<AccountantYearMonthRow, "month" | "monthLabel">
  paidInto: AccountantExportCurrencyTotals["paidInto"]
}

export type AccountantYearReport = {
  /** First month of the 12 (YYYY-MM). */
  from: string
  /** Last month of the 12, even when it has not happened yet. */
  to: string
  periodLabel: string
  timeZone: string
  /** The months that have started, in order: at most 12. */
  months: string[]
  /** False while the 12 months are not over yet (the figures will still change). */
  isComplete: boolean
  monthly: AccountantExport[]
  currencies: AccountantYearCurrency[]
  events: AccountantExportEvent[]
  warnings: string[]
}

/** January of this year in the studio's time zone: the calendar year the report opens on. */
export function defaultAccountantYearStart(now: Date, timeZone: string) {
  return `${accountantMonthOf(now, timeZone).slice(0, 4)}-01`
}

/** The start month asked for when it is a real month that has started, otherwise the default. */
export function resolveAccountantYearStart(requested: string | null | undefined, currentMonth: string, fallback: string) {
  return requested && isAccountantMonth(requested) && requested <= currentMonth ? requested : fallback
}

/** The 12 months from `from`, without the ones after `currentMonth`. */
export function accountantYearMonths(from: string, currentMonth: string) {
  const months: string[] = []
  for (let index = 0; index < ACCOUNTANT_YEAR_MONTHS; index += 1) {
    const month = shiftAccountantMonth(from, index)
    if (month > currentMonth) break
    months.push(month)
  }
  return months
}

export function formatAccountantPeriod(from: string, to: string) {
  return `${formatAccountantMonth(from)} to ${formatAccountantMonth(to)}`
}

function emptyRow() {
  return { sales: { count: 0, minor: 0 }, refunds: { count: 0, minor: 0 }, netMinor: 0, inStudio: { count: 0, minor: 0 } }
}

function vatRateFor(vatRates: Readonly<Record<string, number | null | undefined>> | undefined, currency: string) {
  const rate = vatRates?.[currency]
  return typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? rate : null
}

export function buildAccountantYearReport(input: {
  from: string
  /** The studio's current month; later months are left out. */
  currentMonth: string
  timeZone: string
  /** Payments covering the whole range; each month picks out its own sales and refunds. */
  payments: readonly AccountantExportPayment[]
  stripeAccountLabels?: ReadonlyMap<string, string>
  vatRates?: Readonly<Record<string, number | null | undefined>>
}): AccountantYearReport {
  const to = shiftAccountantMonth(input.from, ACCOUNTANT_YEAR_MONTHS - 1)
  const months = accountantYearMonths(input.from, input.currentMonth)
  // Hand each month only the payments with a sale or refund in it, so a busy studio's year is
  // not walked twelve times (the monthly builder still decides what lands in its month).
  const byMonth = new Map<string, AccountantExportPayment[]>(months.map((month) => [month, []]))
  for (const payment of input.payments) {
    const touched = new Set([accountantMonthOf(payment.settledAt ?? payment.createdAt, input.timeZone)])
    for (const refund of accountantRefundsFor(payment)) touched.add(accountantMonthOf(refund.at, input.timeZone))
    for (const month of touched) byMonth.get(month)?.push(payment)
  }
  const monthly = months.map((month) =>
    buildAccountantExport({
      month,
      timeZone: input.timeZone,
      payments: byMonth.get(month) ?? [],
      stripeAccountLabels: input.stripeAccountLabels,
      vatRates: input.vatRates,
    })
  )

  const codes = [...new Set(monthly.flatMap((report) => report.currencies.map((totals) => totals.currency)))].sort()
  const currencies: AccountantYearCurrency[] = codes.map((currency) => {
    const rate = vatRateFor(input.vatRates, currency)
    const total = { ...emptyRow(), vat: rate === null ? null : { ratePercent: rate, minor: 0, exVatMinor: 0 } }
    const paidInto: AccountantYearCurrency["paidInto"] = []
    const rows = monthly.map((report): AccountantYearMonthRow => {
      const totals = report.currencies.find((item) => item.currency === currency)
      const row: AccountantYearMonthRow = totals
        ? {
            month: report.month,
            monthLabel: report.monthLabel,
            sales: { ...totals.sales },
            refunds: { ...totals.refunds },
            netMinor: totals.netMinor,
            inStudio: { ...totals.inStudio },
            vat: totals.vat ? { ...totals.vat } : null,
          }
        : {
            month: report.month,
            monthLabel: report.monthLabel,
            ...emptyRow(),
            vat: rate === null ? null : { ratePercent: rate, minor: 0, exVatMinor: 0 },
          }
      total.sales.count += row.sales.count
      total.sales.minor += row.sales.minor
      total.refunds.count += row.refunds.count
      total.refunds.minor += row.refunds.minor
      total.netMinor += row.netMinor
      total.inStudio.count += row.inStudio.count
      total.inStudio.minor += row.inStudio.minor
      if (total.vat && row.vat) {
        total.vat.minor += row.vat.minor
        total.vat.exVatMinor += row.vat.exVatMinor
      }
      for (const place of totals?.paidInto ?? []) {
        const existing = paidInto.find((item) => item.key === place.key)
        if (existing) {
          existing.salesMinor += place.salesMinor
          existing.refundsMinor += place.refundsMinor
          existing.netMinor += place.netMinor
          existing.count += place.count
        } else {
          paidInto.push({ ...place })
        }
      }
      return row
    })
    const order = ["own_account", "current_holding", "previous_system", "in_studio"]
    paidInto.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.label.localeCompare(b.label))
    return { currency, months: rows, total, paidInto }
  })

  // Each month is already in time order; a stable sort by currency keeps it.
  const events = monthly.flatMap((report) => report.events).sort((a, b) => a.currency.localeCompare(b.currency))

  return {
    from: input.from,
    to,
    periodLabel: formatAccountantPeriod(input.from, to),
    timeZone: input.timeZone,
    months,
    isComplete: months.length === ACCOUNTANT_YEAR_MONTHS && to < input.currentMonth,
    monthly,
    currencies,
    events,
    warnings: [...new Set(monthly.flatMap((report) => report.warnings))],
  }
}

/** One business's yearly statement: only the money taken in that business's currency. */
export function accountantYearReportForBusiness(report: AccountantYearReport, business: { currency: string }): AccountantYearReport {
  const currency = normalizeCurrencyCode(business.currency)
  return {
    ...report,
    monthly: report.monthly.map((month) => ({
      ...month,
      currencies: month.currencies.filter((totals) => totals.currency === currency),
      events: month.events.filter((event) => event.currency === currency),
    })),
    currencies: report.currencies.filter((totals) => totals.currency === currency),
    events: report.events.filter((event) => event.currency === currency),
  }
}

// ----------------------------------------------------------------------------- CSV

function csvText(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

function csvRow(cells: Array<string | number | { number: string } | null>) {
  return cells
    .map((cell) => {
      if (cell === null) return ""
      if (typeof cell === "number") return String(cell)
      if (typeof cell === "object") return cell.number
      return csvText(cell)
    })
    .join(",")
}

/**
 * Same columns as the monthly CSV: each month's totals per currency, the year's totals and
 * where the money was paid into, then every sale and refund (the monthly CSV's transaction rows).
 */
export function buildAccountantYearCsv(report: AccountantYearReport, studioName: string) {
  const header = csvRow(["Section", "Date", "Type", "Currency", "Count", "Amount", "Paid into", "Reference", "Note"])
  const lines: string[] = [header]
  for (const totals of report.currencies) {
    const code = totals.currency.toUpperCase()
    const money = (minor: number) => ({ number: formatMinorAsDecimal(minor, totals.currency) })
    const block = (section: string, label: string, row: Omit<AccountantYearMonthRow, "month" | "monthLabel">, firstNote: string) => {
      lines.push(csvRow([section, label, "Sales", code, row.sales.count, money(row.sales.minor), "", "", firstNote]))
      lines.push(csvRow([section, label, "Refunds", code, row.refunds.count, money(-row.refunds.minor), "", "", ""]))
      lines.push(csvRow([section, label, "Net sales", code, null, money(row.netMinor), "", "", ""]))
      if (row.inStudio.count > 0) {
        lines.push(csvRow([section, label, "Of which taken in the studio", code, row.inStudio.count, money(row.inStudio.minor), "", "", "Included in sales above"]))
      }
      if (row.vat) {
        lines.push(csvRow([section, label, `VAT included at ${row.vat.ratePercent}%`, code, null, money(row.vat.minor), "", "", ""]))
        lines.push(csvRow([section, label, "Net of VAT", code, null, money(row.vat.exVatMinor), "", "", ""]))
      } else {
        lines.push(csvRow([section, label, "VAT", code, null, null, "", "", "Not set up"]))
      }
    }
    for (const row of totals.months) block("Month total", row.monthLabel, row, studioName)
    block("Year total", report.periodLabel, totals.total, report.isComplete ? studioName : `${studioName}: not over yet`)
    for (const place of totals.paidInto) {
      lines.push(csvRow(["Paid into", report.periodLabel, "Net", code, place.count, money(place.netMinor), place.label, "", ""]))
    }
  }
  // The same transaction lines as the monthly CSV, built directly (never re-split from CSV text).
  lines.push(...accountantTransactionCsvRows(report.events))
  return `﻿${lines.join("\r\n")}\r\n`
}

export function accountantYearFileName(name: string, report: Pick<AccountantYearReport, "from" | "to">) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "studio"
  return `${slug}-yearly-sales-${report.from}-to-${report.to}.csv`
}

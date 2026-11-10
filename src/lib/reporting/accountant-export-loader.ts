import type { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getStudioFeatures } from "@/lib/studio-features/store"
import { resolveStudioTimeZone } from "@/lib/timezone"
import { type AccountingBusiness, buildStudioBusinesses, businessFileSlug } from "@/lib/accountancy/businesses"
import {
  ACCOUNTANT_EXPORT_CASH_STATUSES,
  type AccountantExport,
  accountantExportFileName,
  accountantReportForBusiness,
  accountantMonthOf,
  accountantMonthRangeUtc,
  buildAccountantExport,
  buildAccountantExportCsv,
  defaultAccountantMonth,
  formatAccountantMonth,
  formatMinorAsDecimal,
  isAccountantMonth,
  shiftAccountantMonth,
} from "@/lib/reporting/accountant-export"
import {
  type AccountantYearCurrency,
  type AccountantYearReport,
  accountantYearFileName,
  accountantYearMonths,
  accountantYearReportForBusiness,
  buildAccountantYearCsv,
  buildAccountantYearReport,
  defaultAccountantYearStart,
  resolveAccountantYearStart,
} from "@/lib/reporting/accountant-year-report"

// Reads payments and refunds for the accountant export (one month, or 12 months for the yearly
// report) and answers the page, the CSV download and the printable version. Used by the
// /api/studio and /api/demo routes.

const VAT_SWITCHES = { eur: "staff.vatRateEur", gbp: "staff.vatRateGbp" } as const

function parseVatRate(value: unknown) {
  if (typeof value !== "string" || value === "none") return null
  const rate = Number(value)
  return Number.isFinite(rate) && rate >= 0 && rate < 100 ? rate : null
}

/** Everything that touched the money between `start` and `end` (sales or refunds), in one query. */
function accountantPaymentsWhere(studioId: string, start: Date, end: Date): Prisma.PaymentWhereInput {
  return {
    studioId,
    status: { in: [...ACCOUNTANT_EXPORT_CASH_STATUSES] },
    OR: [
      { settledAt: { gte: start, lt: end } },
      { settledAt: null, createdAt: { gte: start, lt: end } },
      { refundedAt: { gte: start, lt: end } },
      {
        refunds: {
          some: {
            status: "SUCCEEDED",
            OR: [
              { completedAt: { gte: start, lt: end } },
              { completedAt: null, requestedAt: { gte: start, lt: end } },
            ],
          },
        },
      },
    ],
  }
}

/** The studio, its payments in the range and what the export needs around them. */
async function loadAccountantRange(studioId: string, range: (timeZone: string, currentMonth: string) => { start: Date; end: Date }, now: Date) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { name: true, timezone: true, country: true },
  })
  if (!studio) return null
  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country })
  const currentMonth = accountantMonthOf(now, timeZone)
  const { start, end } = range(timeZone, currentMonth)

  const [payments, stripeAccounts, features, firstPayment, locations] = await Promise.all([
    db.payment.findMany({
      where: accountantPaymentsWhere(studioId, start, end),
      select: {
        id: true,
        amount: true,
        amountMinor: true,
        currency: true,
        status: true,
        collectionMethod: true,
        stripeProcessor: true,
        stripeConnectedAccountId: true,
        description: true,
        settledAt: true,
        createdAt: true,
        refundedAmount: true,
        refundedAt: true,
        stripePaymentIntentId: true,
        providerTransactionId: true,
        providerSessionId: true,
        providerAccount: { select: { label: true } },
        refunds: {
          select: { id: true, amountMinor: true, status: true, completedAt: true, requestedAt: true },
        },
      },
    }),
    db.studioStripeAccount.findMany({
      where: { studioId },
      select: {
        stripeAccountId: true,
        label: true,
        currency: true,
        businessName: true,
        isDefault: true,
        disabledAt: true,
        status: true,
        createdAt: true,
        locationId: true,
      },
    }),
    getStudioFeatures(studioId),
    db.payment.findFirst({
      where: { studioId, status: { in: [...ACCOUNTANT_EXPORT_CASH_STATUSES] } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true, settledAt: true },
    }),
    db.location.findMany({ where: { studioId }, select: { id: true, name: true } }),
  ])

  const firstMonth = firstPayment ? accountantMonthOf(firstPayment.settledAt ?? firstPayment.createdAt, timeZone) : currentMonth
  // The months the owner can pick: this month back to the first payment, at most three years.
  const availableMonths: string[] = []
  for (let cursor = currentMonth; availableMonths.length < 36; cursor = shiftAccountantMonth(cursor, -1)) {
    availableMonths.push(cursor)
    if (cursor <= firstMonth) break
  }

  return {
    studioName: studio.name,
    timeZone,
    currentMonth,
    availableMonths,
    payments: payments.map((payment) => ({
      ...payment,
      reference: payment.stripePaymentIntentId || payment.providerTransactionId || payment.providerSessionId || null,
    })),
    stripeAccountLabels: new Map(stripeAccounts.map((account) => [account.stripeAccountId, account.label])),
    vatRates: {
      eur: parseVatRate(features[VAT_SWITCHES.eur]),
      gbp: parseVatRate(features[VAT_SWITCHES.gbp]),
    },
    businessesFor: (currencies: string[]) =>
      buildStudioBusinesses({ studioName: studio.name, accounts: stripeAccounts, locations, extraCurrencies: currencies }),
  }
}

export async function loadAccountantExport(studioId: string, requestedMonth: string | null, now = new Date()) {
  let month = ""
  const loaded = await loadAccountantRange(
    studioId,
    (timeZone, currentMonth) => {
      month =
        requestedMonth && isAccountantMonth(requestedMonth) && requestedMonth <= currentMonth
          ? requestedMonth
          : defaultAccountantMonth(now, timeZone)
      return accountantMonthRangeUtc(month, timeZone)
    },
    now
  )
  if (!loaded) return null
  const { timeZone, payments, stripeAccountLabels, vatRates, currentMonth } = loaded

  const report = buildAccountantExport({ month, timeZone, payments, stripeAccountLabels, vatRates })
  const availableMonths = [...loaded.availableMonths]
  if (!availableMonths.includes(month)) availableMonths.push(month)
  const businesses = loaded.businessesFor(report.currencies.map((totals) => totals.currency))

  return { studioName: loaded.studioName, report, availableMonths, currentMonth, businesses }
}

/** 12 months from `requestedFrom` (default: January this year), with one payments query for the range. */
export async function loadAccountantYearReport(studioId: string, requestedFrom: string | null, now = new Date()) {
  let from = ""
  const loaded = await loadAccountantRange(
    studioId,
    (timeZone, currentMonth) => {
      from = resolveAccountantYearStart(requestedFrom, currentMonth, defaultAccountantYearStart(now, timeZone))
      const months = accountantYearMonths(from, currentMonth)
      return {
        start: accountantMonthRangeUtc(months[0], timeZone).start,
        end: accountantMonthRangeUtc(months[months.length - 1], timeZone).end,
      }
    },
    now
  )
  if (!loaded) return null
  const { timeZone, payments, stripeAccountLabels, vatRates, currentMonth } = loaded

  const report = buildAccountantYearReport({ from, currentMonth, timeZone, payments, stripeAccountLabels, vatRates })
  // The same start months the monthly picker offers, plus the default and the chosen one.
  const availableStarts = [...new Set([...loaded.availableMonths, defaultAccountantYearStart(now, timeZone), from])].sort().reverse()
  const businesses = loaded.businessesFor(report.currencies.map((totals) => totals.currency))

  return { studioName: loaded.studioName, report, availableStarts, currentMonth, businesses }
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export function formatAccountantMoney(minor: number, currency: string) {
  const amount = Number(formatMinorAsDecimal(minor, currency))
  try {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency: currency.toUpperCase() }).format(amount)
  } catch {
    return `${currency.toUpperCase()} ${amount.toFixed(2)}`
  }
}

const CURRENCY_NAMES: Record<string, string> = { eur: "Euro", gbp: "Pound sterling", usd: "US dollar" }

const TIME_ZONE_NAMES: Record<string, string> = { "Europe/London": "UK", "Europe/Dublin": "Irish" }

export function accountantBasisText(timeZone: string) {
  const zone = TIME_ZONE_NAMES[timeZone] ?? timeZone.replaceAll("_", " ")
  return `Sales are counted on the day they were paid and refunds on the day the money went back to the customer, in ${zone} time. Each currency is kept separate.`
}

const count = (value: number) => value.toLocaleString("en-GB")

export const ACCOUNTANT_FEES_TEXT = "Card fees and bank payout dates are not recorded in CURRENT; see your Stripe statement."

export function buildAccountantExportPrintHtml(input: {
  studioName: string
  report: AccountantExport
  generatedAt: Date
  /** Set when this is one business's own statement (studios that trade as more than one business). */
  business?: AccountingBusiness | null
}) {
  const { report, studioName, business } = input
  const heading = business ? business.name : studioName
  const money = formatAccountantMoney
  const blocks = report.currencies.length
    ? report.currencies
        .map((totals) => {
          const code = totals.currency
          const rows = [
            [`Sales (${count(totals.sales.count)})`, money(totals.sales.minor, code)],
            [`Refunds (${count(totals.refunds.count)})`, money(-totals.refunds.minor, code)],
          ]
          const net = [["Net sales", money(totals.netMinor, code)]]
          const extra: string[][] = []
          if (totals.inStudio.count > 0) {
            extra.push([`Of which taken in the studio (${count(totals.inStudio.count)})`, money(totals.inStudio.minor, code)])
          }
          if (totals.vat) {
            extra.push([`VAT included at ${totals.vat.ratePercent}%`, money(totals.vat.minor, code)])
            extra.push(["Net of VAT", money(totals.vat.exVatMinor, code)])
          } else {
            extra.push(["VAT", "Not set up"])
          }
          const tableRows = (items: string[][], className = "") =>
            items
              .map(([label, value]) => `<tr class="${className}"><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`)
              .join("")
          const paidInto = totals.paidInto
            .map((place) => `<tr><th scope="row">${escapeHtml(place.label)}</th><td>${escapeHtml(money(place.netMinor, code))}</td></tr>`)
            .join("")
          return `<section>
  <h2>${escapeHtml(CURRENCY_NAMES[code] || code.toUpperCase())} (${escapeHtml(code.toUpperCase())})</h2>
  <table>${tableRows(rows)}${tableRows(net, "total")}${tableRows(extra)}</table>
  <h3>Paid into</h3>
  <table>${paidInto}</table>
</section>`
        })
        .join("\n")
    : `<p>No sales or refunds were recorded in ${escapeHtml(report.monthLabel)}.</p>`

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(heading)} · sales for ${escapeHtml(report.monthLabel)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #111827; margin: 0; background: #fff; }
  main { max-width: 720px; margin: 0 auto; padding: 32px 20px 48px; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  .sub { color: #4b5563; margin: 0 0 20px; }
  section { border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px 18px; margin-bottom: 16px; break-inside: avoid; }
  h2 { font-size: 17px; margin: 0 0 10px; }
  h3 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; margin: 16px 0 6px; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th { text-align: left; font-weight: 400; color: #374151; padding: 5px 0; }
  td { text-align: right; padding: 5px 0; white-space: nowrap; }
  tr.total th, tr.total td { font-weight: 700; color: #111827; border-top: 1px solid #e5e7eb; }
  .notes { color: #4b5563; font-size: 13px; line-height: 1.5; }
  .bar { display: flex; gap: 8px; margin-bottom: 20px; }
  button { font: inherit; border: 0; border-radius: 8px; padding: 9px 14px; background: #7c3aed; color: #fff; cursor: pointer; }
  @media print { .bar { display: none; } main { padding-top: 0; } section { border-color: #d1d5db; } }
</style>
</head>
<body>
<main>
  <div class="bar"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
  <h1>${escapeHtml(heading)}: sales for ${escapeHtml(report.monthLabel)}</h1>
  <p class="sub">${business ? `${escapeHtml(studioName)} · ` : ""}Monthly ${business ? "sales statement" : "export"} for your accountant, prepared by CURRENT on ${escapeHtml(input.generatedAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: report.timeZone }))}.</p>
  ${blocks}
  <p class="notes">${escapeHtml(accountantBasisText(report.timeZone))} ${escapeHtml(ACCOUNTANT_FEES_TEXT)} Every sale and refund is listed in the CSV download.</p>
</main>
</body>
</html>`
}

function formatGeneratedDate(date: Date, timeZone: string) {
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone })
}

/** Plain words for a yearly report whose 12 months are not over yet; null once they are. */
export function accountantYearNotOverText(report: Pick<AccountantYearReport, "isComplete" | "months" | "to">) {
  if (report.isComplete) return null
  const last = report.months[report.months.length - 1]
  const lastLabel = last ? formatAccountantMonth(last) : formatAccountantMonth(report.to)
  if (report.months.length < 12) {
    return `This year is not over yet: it runs to ${formatAccountantMonth(report.to)}. It shows the months up to ${lastLabel}, and these figures will still change.`
  }
  return `${lastLabel} is not over yet, so these figures will still change.`
}

/**
 * Printable yearly statement: per business (currency) a month-by-month table, the year's total
 * and where the money was paid into, one business per printed page.
 */
export function buildAccountantYearPrintHtml(input: {
  studioName: string
  report: AccountantYearReport
  generatedAt: Date
  /** Set when this is one business's own yearly statement. */
  business?: AccountingBusiness | null
  /** Names each currency's section after its business when every business is printed together. */
  businesses?: readonly AccountingBusiness[]
}) {
  const { report, studioName, business } = input
  const heading = business ? business.name : studioName
  const money = formatAccountantMoney
  const notOver = accountantYearNotOverText(report)
  const notes = `${escapeHtml(accountantBasisText(report.timeZone))} ${escapeHtml(ACCOUNTANT_FEES_TEXT)} Every sale and refund is listed in the CSV download.`
  const sections = report.currencies.length
    ? report.currencies
        .map((totals) => {
          const code = totals.currency
          const currencyName = `${CURRENCY_NAMES[code] || code.toUpperCase()} (${code.toUpperCase()})`
          const owner = business ?? input.businesses?.find((item) => item.currency === code) ?? null
          const vatHeads = totals.total.vat
            ? `<th scope="col">VAT included at ${escapeHtml(String(totals.total.vat.ratePercent))}%</th><th scope="col">Net of VAT</th>`
            : `<th scope="col">VAT</th>`
          const cells = (row: AccountantYearCurrency["total"]) => {
            const vatCells = row.vat
              ? `<td>${escapeHtml(money(row.vat.minor, code))}</td><td>${escapeHtml(money(row.vat.exVatMinor, code))}</td>`
              : `<td class="muted">Not set up</td>`
            return (
              `<td>${escapeHtml(money(row.sales.minor, code))}<span class="n">${escapeHtml(count(row.sales.count))}</span></td>` +
              `<td>${escapeHtml(money(-row.refunds.minor, code))}<span class="n">${escapeHtml(count(row.refunds.count))}</span></td>` +
              `<td class="net">${escapeHtml(money(row.netMinor, code))}</td>${vatCells}`
            )
          }
          const body = totals.months.map((row) => `<tr><th scope="row">${escapeHtml(row.monthLabel)}</th>${cells(row)}</tr>`).join("")
          const inStudio =
            totals.total.inStudio.count > 0
              ? `<p class="small">Of which taken in the studio (${escapeHtml(count(totals.total.inStudio.count))}): ${escapeHtml(money(totals.total.inStudio.minor, code))}, included in sales above.</p>`
              : ""
          const paidInto = totals.paidInto
            .map((place) => `<tr><th scope="row">${escapeHtml(place.label)}</th><td>${escapeHtml(money(place.netMinor, code))}</td></tr>`)
            .join("")
          return `<section class="business">
  <h2>${escapeHtml(owner ? owner.name : currencyName)}</h2>
  <p class="small">${owner ? `${escapeHtml(currencyName)} · ` : ""}${escapeHtml(report.periodLabel)}${notOver ? " (not over yet)" : ""}</p>
  <table class="months">
    <thead><tr><th scope="col">Month</th><th scope="col">Sales</th><th scope="col">Refunds</th><th scope="col">Net sales</th>${vatHeads}</tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr class="total"><th scope="row">Year total</th>${cells(totals.total)}</tr></tfoot>
  </table>
  <p class="small">The small grey numbers are how many sales or refunds there were.${totals.total.vat ? " The year's VAT is each month's VAT added up, so it matches the monthly statements." : ""}</p>
  ${inStudio}
  <h3>Paid into, for the year</h3>
  <table>${paidInto}</table>
  <p class="notes">${notes}</p>
</section>`
        })
        .join("\n")
    : `<section><p>No sales or refunds were recorded from ${escapeHtml(report.periodLabel)}.</p><p class="notes">${notes}</p></section>`

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(heading)} · yearly sales, ${escapeHtml(report.periodLabel)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #111827; margin: 0; background: #fff; }
  main { max-width: 860px; margin: 0 auto; padding: 32px 20px 48px; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  .sub { color: #4b5563; margin: 0 0 20px; }
  .warn { background: #fffbeb; color: #92400e; border-radius: 8px; padding: 10px 14px; margin: 0 0 16px; font-size: 14px; }
  section { border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px 18px; margin-bottom: 16px; }
  h2 { font-size: 17px; margin: 0 0 2px; }
  h3 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; margin: 16px 0 6px; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  table.months { margin-top: 10px; font-size: 14px; }
  table.months thead th { text-align: right; font-size: 12px; font-weight: 600; color: #6b7280; border-bottom: 1px solid #e5e7eb; padding: 4px 0 6px 10px; }
  table.months thead th:first-child { text-align: left; padding-left: 0; }
  table.months td { padding-left: 10px; vertical-align: top; }
  th { text-align: left; font-weight: 400; color: #374151; padding: 5px 0; vertical-align: top; }
  td { text-align: right; padding: 5px 0; white-space: nowrap; }
  td.net { font-weight: 600; }
  td.muted { color: #6b7280; font-style: italic; }
  .n { display: block; font-size: 11px; color: #9ca3af; }
  tr.total th, tr.total td { font-weight: 700; color: #111827; border-top: 1px solid #9ca3af; padding-top: 7px; }
  tr.total .n { font-weight: 400; }
  .small { color: #6b7280; font-size: 12px; margin: 6px 0 0; }
  .notes { color: #4b5563; font-size: 13px; line-height: 1.5; margin: 16px 0 0; }
  .bar { display: flex; gap: 8px; margin-bottom: 20px; }
  button { font: inherit; border: 0; border-radius: 8px; padding: 9px 14px; background: #7c3aed; color: #fff; cursor: pointer; }
  @media print {
    .bar { display: none; }
    main { padding-top: 0; max-width: none; }
    section { border-color: #d1d5db; break-inside: avoid; }
    section.business + section.business { break-before: page; }
  }
</style>
</head>
<body>
<main>
  <div class="bar"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
  <h1>${escapeHtml(heading)}: yearly sales, ${escapeHtml(report.periodLabel)}</h1>
  <p class="sub">${business ? `${escapeHtml(studioName)} · ` : ""}Yearly sales ${business ? "statement" : "report"} for your accountant, prepared by CURRENT on ${escapeHtml(formatGeneratedDate(input.generatedAt, report.timeZone))}.</p>
  ${notOver ? `<p class="warn">${escapeHtml(notOver)}</p>` : ""}
  ${sections}
</main>
</body>
</html>`
}

/** ?period=year&from=YYYY-MM&format=json|csv|print&business=<key> */
async function respondWithAccountantYearReport(studioId: string, searchParams: URLSearchParams) {
  const loaded = await loadAccountantYearReport(studioId, searchParams.get("from"))
  if (!loaded) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  const { studioName, availableStarts, businesses } = loaded
  const requestedBusiness = searchParams.get("business")
  const business = requestedBusiness ? businesses.find((item) => item.key === requestedBusiness) ?? null : null
  if (requestedBusiness && !business) {
    return NextResponse.json({ error: "That business was not found for this studio." }, { status: 404 })
  }
  const filtered = business ? accountantYearReportForBusiness(loaded.report, business) : loaded.report
  const businessOrder = (currency: string) => {
    const index = businesses.findIndex((item) => item.currency === currency)
    return index === -1 ? businesses.length : index
  }
  const report: AccountantYearReport = {
    ...filtered,
    currencies: [...filtered.currencies].sort((a, b) => businessOrder(a.currency) - businessOrder(b.currency)),
  }
  const format = searchParams.get("format")
  const noStore = { "Cache-Control": "private, no-store" }

  if (format === "csv") {
    return new NextResponse(buildAccountantYearCsv(report, business ? `${business.name} (${studioName})` : studioName), {
      headers: {
        ...noStore,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${accountantYearFileName(business ? businessFileSlug(business.name) : studioName, report)}"`,
      },
    })
  }

  if (format === "print") {
    return new NextResponse(buildAccountantYearPrintHtml({ studioName, report, generatedAt: new Date(), business, businesses }), {
      headers: { ...noStore, "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" },
    })
  }

  const businessFor = (currency: string) => {
    const match = businesses.find((item) => item.currency === currency)
    return match ? { key: match.key, name: match.name } : null
  }
  return NextResponse.json(
    {
      studioName,
      period: "year",
      from: report.from,
      to: report.to,
      periodLabel: report.periodLabel,
      isComplete: report.isComplete,
      notOverNote: accountantYearNotOverText(report),
      monthsIncluded: report.months.length,
      availableStarts: availableStarts.map((value) => ({ value, label: formatAccountantMonth(value) })),
      businesses: businesses.map((item) => ({ key: item.key, name: item.name, currency: item.currency })),
      currencies: report.currencies.map((totals) => {
        const code = totals.currency
        const figures = (row: AccountantYearCurrency["total"]) => ({
          sales: { count: row.sales.count, amount: formatAccountantMoney(row.sales.minor, code) },
          refunds: { count: row.refunds.count, amount: formatAccountantMoney(-row.refunds.minor, code) },
          net: formatAccountantMoney(row.netMinor, code),
          vat: row.vat
            ? { ratePercent: row.vat.ratePercent, amount: formatAccountantMoney(row.vat.minor, code), exVat: formatAccountantMoney(row.vat.exVatMinor, code) }
            : null,
        })
        return {
          currency: code,
          name: CURRENCY_NAMES[code] || code.toUpperCase(),
          business: businessFor(code),
          months: totals.months.map((row) => ({ month: row.month, monthLabel: row.monthLabel, ...figures(row) })),
          total: figures(totals.total),
          paidInto: totals.paidInto.map((place) => ({ label: place.label, kind: place.kind, count: place.count, net: formatAccountantMoney(place.netMinor, code) })),
        }
      }),
      transactionCount: report.events.length,
      warnings: report.warnings,
    },
    { headers: noStore }
  )
}

/**
 * GET handler shared by the studio and demo routes.
 * Monthly: ?month=YYYY-MM&format=json|csv|print&business=<key>
 * Yearly:  ?period=year&from=YYYY-MM&format=json|csv|print&business=<key>
 */
export async function respondWithAccountantExport(studioId: string, searchParams: URLSearchParams) {
  if (searchParams.get("period") === "year") return respondWithAccountantYearReport(studioId, searchParams)
  const loaded = await loadAccountantExport(studioId, searchParams.get("month"))
  if (!loaded) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  const { studioName, availableMonths, currentMonth, businesses } = loaded
  // ?business=<key> gives one business its own statement; without it every business is shown.
  const requestedBusiness = searchParams.get("business")
  const business = requestedBusiness ? businesses.find((item) => item.key === requestedBusiness) ?? null : null
  if (requestedBusiness && !business) {
    return NextResponse.json({ error: "That business was not found for this studio." }, { status: 404 })
  }
  const filtered = business ? accountantReportForBusiness(loaded.report, business) : loaded.report
  // Show businesses in one order everywhere (sterling first for Reformed: Enniskillen, then Donegal Town).
  const businessOrder = (currency: string) => {
    const index = businesses.findIndex((item) => item.currency === currency)
    return index === -1 ? businesses.length : index
  }
  const report = {
    ...filtered,
    currencies: [...filtered.currencies].sort((a, b) => businessOrder(a.currency) - businessOrder(b.currency)),
  }
  const format = searchParams.get("format")
  const noStore = { "Cache-Control": "private, no-store" }

  if (format === "csv") {
    return new NextResponse(buildAccountantExportCsv(report, business ? `${business.name} (${studioName})` : studioName), {
      headers: {
        ...noStore,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${accountantExportFileName(business ? businessFileSlug(business.name) : studioName, report.month)}"`,
      },
    })
  }

  if (format === "print") {
    return new NextResponse(buildAccountantExportPrintHtml({ studioName, report, generatedAt: new Date(), business }), {
      headers: { ...noStore, "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" },
    })
  }

  return NextResponse.json(
    {
      studioName,
      month: report.month,
      monthLabel: report.monthLabel,
      isCurrentMonth: report.month === currentMonth,
      timeZone: report.timeZone,
      basis: accountantBasisText(report.timeZone),
      feesNote: ACCOUNTANT_FEES_TEXT,
      availableMonths: availableMonths.map((value) => ({ value, label: formatAccountantMonth(value) })),
      businesses: businesses.map((item) => ({ key: item.key, name: item.name, currency: item.currency })),
      currencies: report.currencies.map((totals) => ({
        currency: totals.currency,
        name: CURRENCY_NAMES[totals.currency] || totals.currency.toUpperCase(),
        business: (() => {
          const match = businesses.find((item) => item.currency === totals.currency)
          return match ? { key: match.key, name: match.name } : null
        })(),
        sales: { count: totals.sales.count, amount: formatAccountantMoney(totals.sales.minor, totals.currency) },
        refunds: { count: totals.refunds.count, amount: formatAccountantMoney(-totals.refunds.minor, totals.currency) },
        net: formatAccountantMoney(totals.netMinor, totals.currency),
        inStudio: { count: totals.inStudio.count, amount: formatAccountantMoney(totals.inStudio.minor, totals.currency) },
        vat: totals.vat
          ? {
              ratePercent: totals.vat.ratePercent,
              amount: formatAccountantMoney(totals.vat.minor, totals.currency),
              exVat: formatAccountantMoney(totals.vat.exVatMinor, totals.currency),
            }
          : null,
        paidInto: totals.paidInto.map((place) => ({
          label: place.label,
          kind: place.kind,
          count: place.count,
          net: formatAccountantMoney(place.netMinor, totals.currency),
        })),
      })),
      transactionCount: report.events.length,
      warnings: report.warnings,
    },
    { headers: noStore }
  )
}

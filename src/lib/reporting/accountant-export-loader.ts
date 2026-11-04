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

// Reads one month of payments and refunds for the accountant export and answers the page,
// the CSV download and the printable version. Used by /api/studio and /api/demo routes.

const VAT_SWITCHES = { eur: "staff.vatRateEur", gbp: "staff.vatRateGbp" } as const

function parseVatRate(value: unknown) {
  if (typeof value !== "string" || value === "none") return null
  const rate = Number(value)
  return Number.isFinite(rate) && rate >= 0 && rate < 100 ? rate : null
}

export async function loadAccountantExport(studioId: string, requestedMonth: string | null, now = new Date()) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { name: true, timezone: true, country: true },
  })
  if (!studio) return null
  const timeZone = resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country })
  const currentMonth = accountantMonthOf(now, timeZone)
  const month =
    requestedMonth && isAccountantMonth(requestedMonth) && requestedMonth <= currentMonth
      ? requestedMonth
      : defaultAccountantMonth(now, timeZone)
  const { start, end } = accountantMonthRangeUtc(month, timeZone)

  const [payments, stripeAccounts, features, firstPayment, locations] = await Promise.all([
    db.payment.findMany({
      where: {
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
      },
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

  const report = buildAccountantExport({
    month,
    timeZone,
    payments: payments.map((payment) => ({
      ...payment,
      reference: payment.stripePaymentIntentId || payment.providerTransactionId || payment.providerSessionId || null,
    })),
    stripeAccountLabels: new Map(stripeAccounts.map((account) => [account.stripeAccountId, account.label])),
    vatRates: {
      eur: parseVatRate(features[VAT_SWITCHES.eur]),
      gbp: parseVatRate(features[VAT_SWITCHES.gbp]),
    },
  })

  const firstMonth = firstPayment ? accountantMonthOf(firstPayment.settledAt ?? firstPayment.createdAt, timeZone) : month
  const availableMonths: string[] = []
  for (let cursor = currentMonth; availableMonths.length < 36; cursor = shiftAccountantMonth(cursor, -1)) {
    availableMonths.push(cursor)
    if (cursor <= firstMonth) break
  }
  if (!availableMonths.includes(month)) availableMonths.push(month)

  const businesses = buildStudioBusinesses({
    studioName: studio.name,
    accounts: stripeAccounts,
    locations,
    extraCurrencies: report.currencies.map((totals) => totals.currency),
  })

  return { studioName: studio.name, report, availableMonths, currentMonth, businesses }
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

/** GET handler shared by the studio and demo routes. ?month=YYYY-MM&format=json|csv|print */
export async function respondWithAccountantExport(studioId: string, searchParams: URLSearchParams) {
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

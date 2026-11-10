import { getCurrencyMinorUnitMultiplier, normalizeCurrencyCode } from "../currency-minor-units"
import { getDatePartsInTimeZone, zonedDateTimeToUtc } from "../timezone"

// Monthly export for the studio's accountant (RRF-038): sales, refunds and where the money
// was paid into, per currency, on a cash basis. A sale counts on the day it was paid and a
// refund on the day the money went back, in the studio's own time zone, so a finished month
// never changes. Kept free of the database; scripts/tests/accountant-export-logic.ts proves
// the totals add up to the payments and refunds underneath.

export const ACCOUNTANT_EXPORT_CASH_STATUSES = ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"] as const

export type AccountantExportPayment = {
  id: string
  amount: number
  amountMinor: number | null
  currency: string
  status: string
  collectionMethod: string
  stripeProcessor: string
  stripeConnectedAccountId: string | null
  description: string | null
  settledAt: Date | null
  createdAt: Date
  refundedAmount: number | null
  refundedAt: Date | null
  reference: string | null
  providerAccount: { label: string } | null
  refunds: ReadonlyArray<{
    id: string
    amountMinor: number
    status: string
    completedAt: Date | null
    requestedAt: Date
  }>
}

export type AccountantPaidIntoKind = "own_account" | "current_holding" | "in_studio" | "previous_system"

export type AccountantExportEvent = {
  kind: "Sale" | "Refund"
  at: Date
  localDate: string
  localTime: string
  currency: string
  /** Positive for sales, negative for refunds, in minor units (cents or pence). */
  amountMinor: number
  paidIntoKey: string
  paidIntoLabel: string
  paidIntoKind: AccountantPaidIntoKind
  reference: string
  paymentId: string
  note: string
}

export type AccountantExportCurrencyTotals = {
  currency: string
  sales: { count: number; minor: number }
  refunds: { count: number; minor: number }
  netMinor: number
  inStudio: { count: number; minor: number }
  vat: { ratePercent: number; minor: number; exVatMinor: number } | null
  paidInto: Array<{
    key: string
    label: string
    kind: AccountantPaidIntoKind
    salesMinor: number
    refundsMinor: number
    netMinor: number
    count: number
  }>
}

export type AccountantExport = {
  month: string
  monthLabel: string
  timeZone: string
  currencies: AccountantExportCurrencyTotals[]
  events: AccountantExportEvent[]
  warnings: string[]
}

const IMPORTED_PAYMENT_PATTERN = /^legitfit/i

/** Sales brought over from the studio's previous booking system when it moved to CURRENT. */
export function isImportedPayment(payment: Pick<AccountantExportPayment, "description">) {
  return IMPORTED_PAYMENT_PATTERN.test((payment.description || "").trim())
}

export function isAccountantMonth(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) return false
  const month = Number(value.slice(5, 7))
  return month >= 1 && month <= 12
}

export function shiftAccountantMonth(month: string, delta: number) {
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(5, 7)) - 1 + delta
  const date = new Date(Date.UTC(year, index, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
}

export function formatAccountantMonth(month: string) {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1))
  return date.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
}

/** The month (YYYY-MM) a moment falls in, in the studio's time zone. */
export function accountantMonthOf(date: Date, timeZone: string) {
  return getDatePartsInTimeZone(date, timeZone).date.slice(0, 7)
}

/** First moment of the month and first moment of the next month, in UTC. */
export function accountantMonthRangeUtc(month: string, timeZone: string) {
  return {
    start: zonedDateTimeToUtc({ date: `${month}-01`, time: "00:00", timeZone }),
    end: zonedDateTimeToUtc({ date: `${shiftAccountantMonth(month, 1)}-01`, time: "00:00", timeZone }),
  }
}

/** The last month that has fully ended, which the export opens on. */
export function defaultAccountantMonth(now: Date, timeZone: string) {
  return shiftAccountantMonth(accountantMonthOf(now, timeZone), -1)
}

function grossMinor(payment: AccountantExportPayment) {
  const value = payment.amountMinor ?? payment.amount
  return Number.isFinite(value) ? Math.round(value) : 0
}

export function describePaidInto(
  payment: AccountantExportPayment,
  stripeAccountLabels: ReadonlyMap<string, string>
): { key: string; label: string; kind: AccountantPaidIntoKind } {
  if (payment.collectionMethod === "EXTERNAL") {
    return { key: "in_studio", label: "Taken in the studio (cash or card machine)", kind: "in_studio" }
  }
  if (isImportedPayment(payment)) {
    return { key: "previous_system", label: "Your previous booking system (brought over to CURRENT)", kind: "previous_system" }
  }
  if (payment.stripeProcessor === "BACKUP") {
    return { key: "current_holding", label: "CURRENT's holding account (CURRENT pays this over to you)", kind: "current_holding" }
  }
  const accountLabel =
    payment.providerAccount?.label ||
    (payment.stripeConnectedAccountId ? stripeAccountLabels.get(payment.stripeConnectedAccountId) : null) ||
    null
  return accountLabel
    ? { key: `own:${accountLabel}`, label: `Your Stripe account: ${accountLabel}`, kind: "own_account" }
    : { key: "own:default", label: "Your Stripe account", kind: "own_account" }
}

/**
 * Money that went back to the customer for one payment, dated when it went back. Refund
 * records are used when they exist; older refunds are only noted on the payment itself
 * (brought-over payments hold that amount in cents, CURRENT's own in whole units).
 */
export function accountantRefundsFor(payment: AccountantExportPayment, warnings: string[] = []) {
  const multiplier = getCurrencyMinorUnitMultiplier(payment.currency)
  const gross = grossMinor(payment)
  const paidAt = payment.settledAt ?? payment.createdAt
  const recorded = payment.refunds.filter((refund) => refund.status === "SUCCEEDED")
  let refunds: Array<{ at: Date; minor: number; id: string }>
  if (recorded.length > 0) {
    refunds = recorded.map((refund) => ({ at: refund.completedAt ?? refund.requestedAt, minor: Math.round(refund.amountMinor), id: refund.id }))
  } else if (payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED") {
    let minor: number | null
    if (payment.refundedAmount == null) {
      minor = payment.status === "REFUNDED" ? gross : null
    } else {
      minor = isImportedPayment(payment)
        ? Math.round(payment.refundedAmount)
        : Math.round(payment.refundedAmount * multiplier)
    }
    if (minor === null) {
      warnings.push(`A part refund on payment ${payment.id} has no amount recorded, so it is not included.`)
      refunds = []
    } else {
      refunds = [{ at: payment.refundedAt ?? paidAt, minor, id: `${payment.id}:refund` }]
    }
  } else {
    refunds = []
  }
  const total = refunds.reduce((sum, refund) => sum + refund.minor, 0)
  if (total > gross) warnings.push(`Refunds on payment ${payment.id} are more than it was paid; they are shown as recorded.`)
  return refunds
}

function formatDay(localDate: string) {
  const [year, month, day] = localDate.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

export function buildAccountantExport(input: {
  month: string
  timeZone: string
  payments: readonly AccountantExportPayment[]
  stripeAccountLabels?: ReadonlyMap<string, string>
  /** VAT rate in percent per lower-case currency code, only where CURRENT has set one. */
  vatRates?: Readonly<Record<string, number | null | undefined>>
}): AccountantExport {
  const warnings: string[] = []
  const events: AccountantExportEvent[] = []
  const labels = input.stripeAccountLabels ?? new Map<string, string>()
  const cashStatuses = new Set<string>(ACCOUNTANT_EXPORT_CASH_STATUSES)

  for (const payment of input.payments) {
    if (!cashStatuses.has(payment.status)) continue
    const currency = normalizeCurrencyCode(payment.currency)
    const paidInto = describePaidInto(payment, labels)
    const paidAt = payment.settledAt ?? payment.createdAt
    const reference = payment.reference || payment.id
    const salePlace = getDatePartsInTimeZone(paidAt, input.timeZone)

    if (salePlace.date.slice(0, 7) === input.month) {
      events.push({
        kind: "Sale",
        at: paidAt,
        localDate: salePlace.date,
        localTime: salePlace.time,
        currency,
        amountMinor: grossMinor(payment),
        paidIntoKey: paidInto.key,
        paidIntoLabel: paidInto.label,
        paidIntoKind: paidInto.kind,
        reference,
        paymentId: payment.id,
        note: paidInto.kind === "in_studio" ? "Recorded in CURRENT, paid in the studio" : "",
      })
    }

    for (const refund of accountantRefundsFor(payment, warnings)) {
      const refundPlace = getDatePartsInTimeZone(refund.at, input.timeZone)
      if (refundPlace.date.slice(0, 7) !== input.month) continue
      events.push({
        kind: "Refund",
        at: refund.at,
        localDate: refundPlace.date,
        localTime: refundPlace.time,
        currency,
        amountMinor: -refund.minor,
        paidIntoKey: paidInto.key,
        paidIntoLabel: paidInto.label,
        paidIntoKind: paidInto.kind,
        reference,
        paymentId: payment.id,
        note: `Refund of a sale on ${formatDay(salePlace.date)}`,
      })
    }
  }

  events.sort(
    (a, b) =>
      a.currency.localeCompare(b.currency) ||
      a.at.getTime() - b.at.getTime() ||
      (a.kind === b.kind ? 0 : a.kind === "Sale" ? -1 : 1) ||
      a.reference.localeCompare(b.reference)
  )

  const byCurrency = new Map<string, AccountantExportCurrencyTotals>()
  for (const event of events) {
    const totals =
      byCurrency.get(event.currency) ??
      {
        currency: event.currency,
        sales: { count: 0, minor: 0 },
        refunds: { count: 0, minor: 0 },
        netMinor: 0,
        inStudio: { count: 0, minor: 0 },
        vat: null,
        paidInto: [],
      }
    if (event.kind === "Sale") {
      totals.sales.count += 1
      totals.sales.minor += event.amountMinor
      if (event.paidIntoKind === "in_studio") {
        totals.inStudio.count += 1
        totals.inStudio.minor += event.amountMinor
      }
    } else {
      totals.refunds.count += 1
      totals.refunds.minor += -event.amountMinor
    }
    totals.netMinor += event.amountMinor
    let place = totals.paidInto.find((row) => row.key === event.paidIntoKey)
    if (!place) {
      place = { key: event.paidIntoKey, label: event.paidIntoLabel, kind: event.paidIntoKind, salesMinor: 0, refundsMinor: 0, netMinor: 0, count: 0 }
      totals.paidInto.push(place)
    }
    if (event.kind === "Sale") {
      place.salesMinor += event.amountMinor
      place.count += 1
    } else {
      place.refundsMinor += -event.amountMinor
    }
    place.netMinor += event.amountMinor
    byCurrency.set(event.currency, totals)
  }

  const paidIntoOrder: AccountantPaidIntoKind[] = ["own_account", "current_holding", "previous_system", "in_studio"]
  const currencies = [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency))
  for (const totals of currencies) {
    totals.paidInto.sort((a, b) => paidIntoOrder.indexOf(a.kind) - paidIntoOrder.indexOf(b.kind) || a.label.localeCompare(b.label))
    const rate = input.vatRates?.[totals.currency]
    if (typeof rate === "number" && Number.isFinite(rate) && rate >= 0) {
      // Prices include VAT, so the VAT inside a total is total × rate ÷ (100 + rate).
      const vatMinor = Math.round((totals.netMinor * rate) / (100 + rate))
      totals.vat = { ratePercent: rate, minor: vatMinor, exVatMinor: totals.netMinor - vatMinor }
    }
  }

  return {
    month: input.month,
    monthLabel: formatAccountantMonth(input.month),
    timeZone: input.timeZone,
    currencies,
    events,
    warnings,
  }
}

/**
 * One business's own statement ("dual statements" for studios that trade as two businesses):
 * only the sales and refunds taken in that business's currency.
 */
export function accountantReportForBusiness(report: AccountantExport, business: { currency: string }): AccountantExport {
  const currency = normalizeCurrencyCode(business.currency)
  return {
    ...report,
    currencies: report.currencies.filter((totals) => totals.currency === currency),
    events: report.events.filter((event) => event.currency === currency),
  }
}

// ----------------------------------------------------------------------------- CSV

export function formatMinorAsDecimal(minor: number, currency: string) {
  const multiplier = getCurrencyMinorUnitMultiplier(currency)
  const decimals = multiplier === 1 ? 0 : 2
  return (minor / multiplier).toFixed(decimals)
}

function csvText(value: string) {
  // Spreadsheet programs run cells that start with = + - @ as formulas.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

type CsvNumber = { number: string }

function csvRow(cells: Array<string | number | CsvNumber | null>) {
  return cells
    .map((cell) => {
      if (cell === null) return ""
      if (typeof cell === "number") return String(cell)
      if (typeof cell === "object") return cell.number
      return csvText(cell)
    })
    .join(",")
}

function csvAmount(minor: number, currency: string): CsvNumber {
  // Unquoted numbers so the accountant's spreadsheet can add them up.
  return { number: formatMinorAsDecimal(minor, currency) }
}

export function buildAccountantExportCsv(report: AccountantExport, studioName: string) {
  const lines: string[] = [
    csvRow(["Section", "Date", "Type", "Currency", "Count", "Amount", "Paid into", "Reference", "Note"]),
  ]
  const month = report.monthLabel
  for (const totals of report.currencies) {
    const code = totals.currency.toUpperCase()
    const money = (minor: number) => csvAmount(minor, totals.currency)
    lines.push(csvRow(["Month total", month, "Sales", code, totals.sales.count, money(totals.sales.minor), "", "", studioName]))
    lines.push(csvRow(["Month total", month, "Refunds", code, totals.refunds.count, money(-totals.refunds.minor), "", "", ""]))
    lines.push(csvRow(["Month total", month, "Net sales", code, null, money(totals.netMinor), "", "", ""]))
    if (totals.inStudio.count > 0) {
      lines.push(csvRow(["Month total", month, "Of which taken in the studio", code, totals.inStudio.count, money(totals.inStudio.minor), "", "", "Included in sales above"]))
    }
    if (totals.vat) {
      lines.push(csvRow(["Month total", month, `VAT included at ${totals.vat.ratePercent}%`, code, null, money(totals.vat.minor), "", "", ""]))
      lines.push(csvRow(["Month total", month, "Net of VAT", code, null, money(totals.vat.exVatMinor), "", "", ""]))
    } else {
      lines.push(csvRow(["Month total", month, "VAT", code, null, null, "", "", "Not set up"]))
    }
    for (const place of totals.paidInto) {
      lines.push(csvRow(["Paid into", month, "Net", code, place.count, money(place.netMinor), place.label, "", ""]))
    }
  }
  lines.push(...accountantTransactionCsvRows(report.events))
  // A byte-order mark so Excel on Windows reads accented names as UTF-8.
  return `\uFEFF${lines.join("\r\n")}\r\n`
}

/** One CSV line per sale or refund; shared by the monthly and yearly exports. */
export function accountantTransactionCsvRows(events: readonly AccountantExportEvent[]) {
  return events.map((event) =>
    csvRow([
      "Transaction",
      `${event.localDate} ${event.localTime}`,
      event.kind,
      event.currency.toUpperCase(),
      null,
      csvAmount(event.amountMinor, event.currency),
      event.paidIntoLabel,
      event.reference,
      event.note,
    ])
  )
}

export function accountantExportFileName(studioName: string, month: string) {
  const slug = studioName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "studio"
  return `${slug}-sales-${month}.csv`
}

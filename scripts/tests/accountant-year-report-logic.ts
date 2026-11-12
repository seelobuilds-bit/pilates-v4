import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { type AccountantExportPayment, accountantMonthOf, buildAccountantExport } from "../../src/lib/reporting/accountant-export"
import { statementCards, statementFileBusinessKey, statementFileHref } from "../../src/lib/reporting/statement-links"
import {
  accountantYearFileName,
  accountantYearMonths,
  accountantYearReportForBusiness,
  buildAccountantYearCsv,
  buildAccountantYearReport,
  defaultAccountantYearStart,
  resolveAccountantYearStart,
} from "../../src/lib/reporting/accountant-year-report"

// Yearly sales report for the accountant (Tommy, 9 Nov 2026: "I need to be able to print yearly
// sales reports as well for the accountant"). 12 months from a chosen month, per business
// (currency), adding up to the monthly statements to the cent, VAT included.

const tz = "Europe/London"

let seq = 0
function payment(overrides: Partial<AccountantExportPayment>): AccountantExportPayment {
  seq += 1
  return {
    id: `pay_${seq}`,
    amount: 1700,
    amountMinor: 1700,
    currency: "eur",
    status: "SUCCEEDED",
    collectionMethod: "ONLINE",
    stripeProcessor: "PRIMARY",
    stripeConnectedAccountId: null,
    description: "Single Class",
    settledAt: new Date("2026-03-10T10:00:00Z"),
    createdAt: new Date("2026-03-10T09:59:00Z"),
    refundedAmount: null,
    refundedAt: null,
    reference: `pi_${seq}`,
    providerAccount: { label: "Shapecrest - Donegal Town" },
    refunds: [],
    ...overrides,
  }
}

// --- Which months -----------------------------------------------------------------------------
assert.equal(defaultAccountantYearStart(new Date("2026-11-10T12:00:00Z"), tz), "2026-01", "opens on January this year")
// 00:30 on 1 January in Ireland is still 31 December in UTC; the studio's time decides.
assert.equal(defaultAccountantYearStart(new Date("2026-12-31T23:30:00Z"), "Europe/Dublin"), "2026-01")
assert.equal(defaultAccountantYearStart(new Date("2027-01-01T00:30:00Z"), "Europe/Dublin"), "2027-01")
assert.equal(resolveAccountantYearStart("2025-04", "2026-11", "2026-01"), "2025-04", "any start month can be picked")
assert.equal(resolveAccountantYearStart("2026-12", "2026-11", "2026-01"), "2026-01", "a start month in the future falls back")
assert.equal(resolveAccountantYearStart("2026-13", "2026-11", "2026-01"), "2026-01")
assert.equal(resolveAccountantYearStart(null, "2026-11", "2026-01"), "2026-01")
assert.deepEqual(accountantYearMonths("2025-04", "2026-11"), [
  "2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03",
])
assert.deepEqual(accountantYearMonths("2026-01", "2026-03"), ["2026-01", "2026-02", "2026-03"], "months that have not started are left out")

// --- A year of money in two currencies ----------------------------------------------------------
seq = 0
const payments: AccountantExportPayment[] = [
  // Euro (Donegal Town). Ordinary sales spread over the year.
  payment({ amountMinor: 1700, settledAt: new Date("2026-01-05T10:00:00Z") }),
  payment({ amountMinor: 7000, settledAt: new Date("2026-02-14T10:00:00Z") }),
  payment({ amountMinor: 3333, settledAt: new Date("2026-03-20T10:00:00Z") }),
  payment({ amountMinor: 1111, settledAt: new Date("2026-05-01T10:00:00Z") }),
  payment({ amountMinor: 2222, settledAt: new Date("2026-05-02T10:00:00Z") }),
  // Paid at 00:30 on 1 July Irish summer time (23:30 UTC on 30 June): a July sale.
  payment({ amountMinor: 2100, settledAt: new Date("2026-06-30T23:30:00Z") }),
  // Sold in March, refunded in June: the sale stays in March and the refund lands in June.
  payment({
    amountMinor: 6000,
    status: "REFUNDED",
    settledAt: new Date("2026-03-28T10:00:00Z"),
    refunds: [{ id: "rf_mar", amountMinor: 6000, status: "SUCCEEDED", completedAt: new Date("2026-06-03T09:00:00Z"), requestedAt: new Date("2026-06-03T08:00:00Z") }],
  }),
  // Sold in December 2025 (before the year), refunded in January: only the refund is in this year.
  payment({
    amountMinor: 4000,
    status: "PARTIALLY_REFUNDED",
    settledAt: new Date("2025-12-20T10:00:00Z"),
    refundedAmount: 15,
    refundedAt: new Date("2026-01-04T10:00:00Z"),
  }),
  // Taken in the studio, and one into CURRENT's holding account.
  payment({ amountMinor: 2000, collectionMethod: "EXTERNAL", providerAccount: null, settledAt: new Date("2026-08-08T10:00:00Z") }),
  payment({ amountMinor: 7000, stripeProcessor: "BACKUP", providerAccount: null, settledAt: new Date("2026-10-08T10:00:00Z") }),
  // In November (this month, not over yet).
  payment({ amountMinor: 1500, settledAt: new Date("2026-11-02T10:00:00Z") }),
  // Dated December 2026: a month that has not started yet, so it is left out.
  payment({ amountMinor: 99999, settledAt: new Date("2026-12-02T10:00:00Z") }),
  // Not money.
  payment({ amountMinor: 9900, status: "FAILED", settledAt: new Date("2026-04-02T10:00:00Z") }),
  // Sterling (Enniskillen), never mixed with euro.
  payment({ currency: "gbp", amountMinor: 1850, providerAccount: { label: "Reformed Pilates - Enniskillen" }, settledAt: new Date("2026-02-03T10:00:00Z") }),
  payment({ currency: "GBP", amountMinor: 2400, providerAccount: { label: "Reformed Pilates - Enniskillen" }, settledAt: new Date("2026-04-30T22:30:00Z") }),
  payment({
    currency: "gbp",
    amountMinor: 3600,
    providerAccount: { label: "Reformed Pilates - Enniskillen" },
    status: "REFUNDED",
    settledAt: new Date("2026-08-31T10:00:00Z"),
    refunds: [{ id: "rf_gbp", amountMinor: 3600, status: "SUCCEEDED", completedAt: null, requestedAt: new Date("2026-09-01T10:00:00Z") }],
  }),
  payment({ currency: "gbp", amountMinor: 1600, description: "LegitFit Enniskillen: Single Class", providerAccount: null, settledAt: new Date("2026-01-15T10:00:00Z") }),
]

const vatRates = { eur: 13.5, gbp: null }
const year = buildAccountantYearReport({ from: "2026-01", currentMonth: "2026-11", timeZone: tz, payments, vatRates })

assert.equal(year.from, "2026-01")
assert.equal(year.to, "2026-12")
assert.equal(year.periodLabel, "January 2026 to December 2026")
assert.equal(year.months.length, 11, "December 2026 has not started, so it is left out")
assert.equal(year.isComplete, false)
assert.deepEqual(year.warnings, [])
assert.deepEqual(year.currencies.map((totals) => totals.currency), ["eur", "gbp"])
assert.ok(!year.events.some((event) => event.amountMinor === 99999), "money dated in a future month is not shown")
for (const event of year.events) assert.ok(year.months.includes(accountantMonthOf(event.at, tz)), "every transaction is inside the months shown")

// The year's totals are the sum of the monthly reports, VAT included, to the cent.
const monthlyReports = year.months.map((month) => buildAccountantExport({ month, timeZone: tz, payments, vatRates }))
for (const totals of year.currencies) {
  const months = monthlyReports.map((report) => report.currencies.find((row) => row.currency === totals.currency) ?? null)
  const sum = (pick: (row: NonNullable<(typeof months)[number]>) => number) => months.reduce((total, row) => total + (row ? pick(row) : 0), 0)
  assert.equal(totals.total.sales.minor, sum((row) => row.sales.minor), `${totals.currency}: year sales = sum of months`)
  assert.equal(totals.total.sales.count, sum((row) => row.sales.count))
  assert.equal(totals.total.refunds.minor, sum((row) => row.refunds.minor), `${totals.currency}: year refunds = sum of months`)
  assert.equal(totals.total.refunds.count, sum((row) => row.refunds.count))
  assert.equal(totals.total.netMinor, sum((row) => row.netMinor), `${totals.currency}: year net = sum of months`)
  assert.equal(totals.total.inStudio.minor, sum((row) => row.inStudio.minor))
  if (totals.currency === "eur") {
    assert.equal(totals.total.vat?.minor, sum((row) => row.vat?.minor ?? 0), "year VAT = each month's VAT added up")
    assert.equal(totals.total.vat?.exVatMinor, sum((row) => row.vat?.exVatMinor ?? 0))
    assert.equal(totals.total.vat!.minor + totals.total.vat!.exVatMinor, totals.total.netMinor)
    // Each month's own VAT row is the monthly statement's figure.
    totals.months.forEach((row, index) => assert.equal(row.vat?.minor ?? 0, months[index]?.vat?.minor ?? 0, `${row.month}: VAT matches the monthly statement`))
  } else {
    assert.equal(totals.total.vat, null, "no VAT unless CURRENT has set a rate")
    assert.ok(totals.months.every((row) => row.vat === null))
  }
  assert.equal(totals.months.length, year.months.length, "a row for every month, even an empty one")
  assert.equal(totals.paidInto.reduce((total, place) => total + place.netMinor, 0), totals.total.netMinor, `${totals.currency}: paid into adds up`)
  const events = year.events.filter((event) => event.currency === totals.currency)
  assert.equal(events.reduce((total, event) => total + event.amountMinor, 0), totals.total.netMinor, `${totals.currency}: transactions add up`)
}

// Expected figures, worked out by hand.
const eur = year.currencies[0]
const eurRow = (month: string) => eur.months.find((row) => row.month === month)!
assert.deepEqual(eur.total.sales, { count: 10, minor: 1700 + 7000 + 3333 + 1111 + 2222 + 2100 + 6000 + 2000 + 7000 + 1500 })
assert.deepEqual(eur.total.refunds, { count: 2, minor: 6000 + 1500 })
// A sale and its refund in different months land in their own months.
assert.deepEqual(eurRow("2026-03").sales, { count: 2, minor: 3333 + 6000 }, "the March sale stays in March")
assert.deepEqual(eurRow("2026-06").refunds, { count: 1, minor: 6000 }, "its refund lands in June")
assert.deepEqual(eurRow("2026-06").sales, { count: 0, minor: 0 })
assert.deepEqual(eurRow("2026-01").refunds, { count: 1, minor: 1500 }, "a refund of last year's sale counts this January")
assert.deepEqual(eurRow("2026-07").sales, { count: 1, minor: 2100 }, "00:30 on 1 July is July")
assert.deepEqual(eurRow("2026-04"), { month: "2026-04", monthLabel: "April 2026", sales: { count: 0, minor: 0 }, refunds: { count: 0, minor: 0 }, netMinor: 0, inStudio: { count: 0, minor: 0 }, vat: { ratePercent: 13.5, minor: 0, exVatMinor: 0 } }, "failed payments never count")
assert.deepEqual(eur.total.inStudio, { count: 1, minor: 2000 })
assert.deepEqual(
  eur.paidInto.map((place) => place.label),
  ["Your Stripe account: Shapecrest - Donegal Town", "CURRENT's holding account (CURRENT pays this over to you)", "Taken in the studio (cash or card machine)"]
)
const gbp = year.currencies[1]
// 22:30 UTC on 30 April is 23:30 in the UK: still April.
assert.equal(gbp.months.find((row) => row.month === "2026-04")?.sales.minor, 2400)
assert.equal(gbp.months.find((row) => row.month === "2026-08")?.sales.minor, 3600, "sterling sale in August")
assert.equal(gbp.months.find((row) => row.month === "2026-09")?.refunds.minor, 3600, "its refund in September")

// A full 12 months that are over: nothing left out.
{
  const full = buildAccountantYearReport({ from: "2025-11", currentMonth: "2026-11", timeZone: tz, payments })
  assert.equal(full.months.length, 12)
  assert.equal(full.to, "2026-10")
  assert.equal(full.isComplete, true)
  assert.ok(full.events.some((event) => event.paymentId === payments[7].id && event.kind === "Sale"), "December 2025 sale is inside Nov 2025 to Oct 2026")
  const ending = buildAccountantYearReport({ from: "2025-12", currentMonth: "2026-11", timeZone: tz, payments })
  assert.equal(ending.months.length, 12)
  assert.equal(ending.isComplete, false, "the 12th month is this month, so it is not over yet")
}

// --- One business: only its own currency --------------------------------------------------------
{
  const donegal = accountantYearReportForBusiness(year, { currency: "EUR" })
  assert.deepEqual(donegal.currencies.map((totals) => totals.currency), ["eur"])
  assert.ok(donegal.events.length > 0 && donegal.events.every((event) => event.currency === "eur"))
  assert.ok(donegal.monthly.every((month) => month.currencies.every((totals) => totals.currency === "eur") && month.events.every((event) => event.currency === "eur")))
  const enniskillen = accountantYearReportForBusiness(year, { currency: "gbp" })
  assert.deepEqual(enniskillen.currencies.map((totals) => totals.currency), ["gbp"])
  assert.ok(enniskillen.events.every((event) => event.currency === "gbp"))
  const csv = buildAccountantYearCsv(enniskillen, "Reformed Pilates - Enniskillen (Reformed)")
  assert.ok(!csv.includes('"EUR"'), "the sterling business's CSV has no euro")
}

// --- CSV: totals per month, the year, then every transaction; numbers unquoted -----------------
{
  const withBom = buildAccountantYearCsv(year, "=Reformed")
  assert.ok(withBom.startsWith("﻿"))
  const lines = withBom.slice(1).trim().split("\r\n")
  assert.equal(lines[0], '"Section","Date","Type","Currency","Count","Amount","Paid into","Reference","Note"')
  assert.ok(lines.includes('"Month total","March 2026","Sales","EUR",2,93.33,"","","\'=Reformed"'), "monthly row, formula-safe name, plain numbers")
  assert.ok(lines.includes('"Month total","June 2026","Refunds","EUR",1,-60.00,"","",""'))
  assert.ok(lines.includes('"Month total","April 2026","Sales","EUR",0,0.00,"","","\'=Reformed"'), "empty months are still listed")
  assert.ok(lines.includes(`"Year total","January 2026 to December 2026","Net sales","EUR",,${((eur.total.netMinor) / 100).toFixed(2)},"","",""`))
  assert.ok(lines.includes(`"Year total","January 2026 to December 2026","VAT included at 13.5%","EUR",,${(eur.total.vat!.minor / 100).toFixed(2)},"","",""`))
  assert.ok(lines.includes('"Year total","January 2026 to December 2026","VAT","GBP",,,"","","Not set up"'))
  assert.ok(lines.some((line) => line.startsWith('"Year total","January 2026 to December 2026","Sales","EUR"') && line.endsWith('"\'=Reformed: not over yet"')))
  assert.ok(lines.some((line) => line.startsWith('"Paid into","January 2026 to December 2026","Net","EUR"')))
  // Every amount and count cell is a bare number (or empty), never quoted.
  for (const line of lines.slice(1)) {
    const cells = line.split(",")
    assert.match(cells[4], /^(\d+)?$/, `count unquoted: ${line}`)
    assert.match(cells[5], /^(-?\d+\.\d{2})?$/, `amount unquoted: ${line}`)
  }
  const transactions = lines.filter((line) => line.startsWith('"Transaction"'))
  assert.equal(transactions.length, year.events.length, "every sale and refund is listed")
  const firstTransaction = lines.findIndex((line) => line.startsWith('"Transaction"'))
  assert.ok(lines.slice(firstTransaction).every((line) => line.startsWith('"Transaction"')), "transactions come after the totals")
  for (const currency of ["EUR", "GBP"]) {
    const totals = year.currencies.find((row) => row.currency === currency.toLowerCase())!
    const csvTotal = transactions.filter((line) => line.includes(`"${currency}"`)).reduce((sum, line) => sum + Math.round(Number(line.split(",")[5]) * 100), 0)
    assert.equal(csvTotal, totals.total.netMinor, `${currency}: the CSV's transactions add up to the year's net sales`)
  }
  assert.equal(accountantYearFileName("Reformed Pilates", year), "reformed-pilates-yearly-sales-2026-01-to-2026-12.csv")
}

// --- Statement links -----------------------------------------------------------------------------
{
  const api = "/api/studio/reports/accountant"
  const two = statementCards(
    [
      { key: "gbp", name: "Enniskillen", currency: "gbp" },
      { key: "eur", name: "Donegal Town", currency: "eur" },
    ],
    [{ currency: "eur", name: "Euro", business: { key: "eur", name: "Donegal Town" } }]
  )
  assert.deepEqual(two.map((card) => card.title), ["Enniskillen", "Donegal Town"], "one card per business, even with no sales")
  assert.equal(statementFileBusinessKey(two, two[1]), "eur", "two businesses: each card prints its own statement")
  assert.equal(
    statementFileHref({ apiPath: api, period: { kind: "month", month: "2026-10" }, format: "print", businessKey: "eur" }),
    `${api}?month=2026-10&business=eur&format=print`
  )
  assert.equal(
    statementFileHref({ apiPath: api, period: { kind: "year", from: "2026-01" }, format: "csv", businessKey: "gbp" }),
    `${api}?period=year&from=2026-01&business=gbp&format=csv`
  )
  assert.equal(
    statementFileHref({ apiPath: api, period: { kind: "year", from: "2026-01" }, format: "print", businessKey: null }),
    `${api}?period=year&from=2026-01&format=print`,
    "all businesses together: no business in the link"
  )
  const one = statementCards([{ key: "eur", name: "Main account", currency: "eur" }], [])
  assert.equal(statementFileBusinessKey(one, one[0]), null, "a single business keeps the whole-studio file, headed with the studio's name")
  const loose = statementCards([], [{ currency: "usd", name: "US dollar" }])
  assert.deepEqual(loose, [{ id: "usd", title: "US dollar (USD)", currency: "usd", businessKey: null }], "a currency with no business still gets a card")
}

// --- Wiring --------------------------------------------------------------------------------------
{
  const loader = readFileSync("src/lib/reporting/accountant-export-loader.ts", "utf8")
  assert.match(loader, /searchParams\.get\("period"\) === "year"/, "?period=year answers with the yearly report")
  assert.equal((loader.match(/db\.payment\.findMany\(/g) ?? []).length, 1, "the month and the year share one payments query")
  assert.match(loader, /section\.business \+ section\.business \{ break-before: page; \}/, "one business per printed page")
  assert.match(loader, /Print or save as PDF/)
  const page = readFileSync("src/components/reports/accountant-export-page.tsx", "utf8")
  assert.match(page, /Sales reports for your accountant/)
  assert.match(page, /<StatementsPanel apiPath=\{apiPath\} \/>/, "the page shows the shared statements panel")
  // One month and a whole year sit in the same panel, so nothing sends the owner to another page.
  const panel = readFileSync("src/components/reports/statements-panel.tsx", "utf8")
  assert.match(panel, /12 months from/)
  assert.match(panel, /Print yearly statement/)
  assert.match(panel, /statementFileHref\(\{ apiPath, period: filePeriod, format, businessKey \}\)/, "every file link comes from the tested helper")
  assert.doesNotMatch(panel, /next\/link/, "the statements panel never navigates away")
  const tab = readFileSync("src/components/accountancy/statements-section.tsx", "utf8")
  assert.match(tab, /<StatementsPanel apiPath="\/api\/studio\/reports\/accountant" \/>/, "Accountancy > Statements shows the same panel")
  assert.doesNotMatch(tab, /next\/link/, "no link out of the Statements tab")
  for (const route of ["src/app/api/studio/reports/accountant/route.ts", "src/app/api/demo/reports/accountant/route.ts"]) {
    assert.match(readFileSync(route, "utf8"), /respondWithAccountantExport\(studioId, request\.nextUrl\.searchParams\)/, `${route} uses the shared handler`)
  }
}

console.log("Accountant yearly report logic passed")

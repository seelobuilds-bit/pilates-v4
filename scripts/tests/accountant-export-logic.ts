import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  type AccountantExportPayment,
  accountantMonthOf,
  accountantMonthRangeUtc,
  accountantRefundsFor,
  buildAccountantExport,
  buildAccountantExportCsv,
  defaultAccountantMonth,
  isAccountantMonth,
  shiftAccountantMonth,
} from "../../src/lib/reporting/accountant-export"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"

// RRF-038 (Riverflow; Reformed had it built offline on 23 Sep 2026): a monthly export for the
// accountant whose totals match the payments and refunds underneath, to the cent, with euro
// and sterling never mixed and VAT only where CURRENT has set a rate.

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
    settledAt: new Date("2026-08-10T10:00:00Z"),
    createdAt: new Date("2026-08-10T09:59:00Z"),
    refundedAmount: null,
    refundedAt: null,
    reference: `pi_${seq}`,
    providerAccount: { label: "Shapecrest - Donegal Town" },
    refunds: [],
    ...overrides,
  }
}

// --- Months in the studio's own time ------------------------------------------------------------
assert.equal(isAccountantMonth("2026-08"), true)
assert.equal(isAccountantMonth("2026-13"), false)
assert.equal(isAccountantMonth("2026-8"), false)
assert.equal(shiftAccountantMonth("2026-01", -1), "2025-12")
assert.equal(shiftAccountantMonth("2026-12", 1), "2027-01")
// 23:30 UTC on 31 July is 00:30 on 1 August in Ireland and the UK (summer time).
assert.equal(accountantMonthOf(new Date("2026-07-31T23:30:00Z"), tz), "2026-08")
assert.equal(accountantMonthOf(new Date("2026-07-31T23:30:00Z"), "Europe/Dublin"), "2026-08")
assert.equal(accountantMonthOf(new Date("2026-01-31T23:30:00Z"), tz), "2026-01", "winter time equals UTC")
assert.deepEqual(accountantMonthRangeUtc("2026-08", tz), {
  start: new Date("2026-07-31T23:00:00Z"),
  end: new Date("2026-08-31T23:00:00Z"),
})
assert.equal(defaultAccountantMonth(new Date("2026-09-25T12:00:00Z"), tz), "2026-08", "opens on the last finished month")
assert.equal(defaultAccountantMonth(new Date("2026-01-03T12:00:00Z"), tz), "2025-12")

// --- Refunds dated when the money went back --------------------------------------------------
{
  const warnings: string[] = []
  const recorded = accountantRefundsFor(
    payment({
      status: "PARTIALLY_REFUNDED",
      refundedAmount: 5,
      refunds: [
        { id: "r1", amountMinor: 500, status: "SUCCEEDED", completedAt: new Date("2026-09-02T10:00:00Z"), requestedAt: new Date("2026-09-02T09:00:00Z") },
        { id: "r2", amountMinor: 300, status: "FAILED", completedAt: null, requestedAt: new Date("2026-09-03T09:00:00Z") },
      ],
    }),
    warnings
  )
  assert.deepEqual(recorded.map((refund) => refund.minor), [500], "refund records win and failed ones never count")
  // Older CURRENT refunds are only noted on the payment, in whole euro.
  const legacy = accountantRefundsFor(payment({ status: "REFUNDED", refundedAmount: 17, refundedAt: new Date("2026-08-20T10:00:00Z") }), warnings)
  assert.deepEqual(legacy.map((refund) => refund.minor), [1700])
  // Payments brought over from LegitFit hold the refunded amount in cents.
  const imported = accountantRefundsFor(
    payment({ description: "LegitFit Enniskillen: Single Class", currency: "gbp", status: "REFUNDED", refundedAmount: 1700, refundedAt: new Date("2026-06-20T10:00:00Z") }),
    warnings
  )
  assert.deepEqual(imported.map((refund) => refund.minor), [1700])
  // A full refund with no amount noted gives back the whole payment.
  const whole = accountantRefundsFor(payment({ status: "REFUNDED", refundedAmount: null }), warnings)
  assert.deepEqual(whole.map((refund) => refund.minor), [1700])
  assert.equal(whole[0].at.toISOString(), "2026-08-10T10:00:00.000Z", "no refund date: dated with the sale")
  assert.deepEqual(warnings, [])
  const unknownPart = accountantRefundsFor(payment({ status: "PARTIALLY_REFUNDED", refundedAmount: null }), warnings)
  assert.deepEqual(unknownPart, [])
  assert.equal(warnings.length, 1, "a part refund with no amount is flagged, not guessed")
}

// --- A realistic month: two currencies, every kind of money route -------------------------------
seq = 0
const payments: AccountantExportPayment[] = [
  // Euro, paid into the studio's own Stripe account.
  payment({ amountMinor: 1700 }),
  payment({ amountMinor: 7000, description: "4 Class Membership" }),
  // Paid at 00:30 on 1 August (23:30 UTC on 31 July): an August sale.
  payment({ amountMinor: 2100, settledAt: new Date("2026-07-31T23:30:00Z"), createdAt: new Date("2026-07-31T23:29:00Z") }),
  // Paid on 31 August at 23:30 local = 22:30 UTC: August. At 00:10 on 1 Sep local: September.
  payment({ amountMinor: 1700, settledAt: new Date("2026-08-31T22:30:00Z") }),
  payment({ amountMinor: 1700, settledAt: new Date("2026-08-31T23:10:00Z") }),
  // Older payment without a settled time falls back to when it was created.
  payment({ amountMinor: 5500, settledAt: null, createdAt: new Date("2026-08-15T12:00:00Z") }),
  // July sale refunded in August: the refund lands in August, the sale stays in July.
  payment({
    amountMinor: 6000,
    status: "REFUNDED",
    settledAt: new Date("2026-07-20T10:00:00Z"),
    refunds: [{ id: "rf_jul", amountMinor: 6000, status: "SUCCEEDED", completedAt: new Date("2026-08-03T09:00:00Z"), requestedAt: new Date("2026-08-03T08:00:00Z") }],
  }),
  // August sale, part refunded in August on a record, noted on the payment in whole euro.
  payment({ amountMinor: 10000, status: "PARTIALLY_REFUNDED", refundedAmount: 50, refundedAt: new Date("2026-08-12T10:00:00Z") }),
  // Taken in the studio (cash or card machine): in the totals, on its own line.
  payment({ amountMinor: 2000, collectionMethod: "EXTERNAL", providerAccount: null, description: "Single Class - paid outside app" }),
  // CURRENT's holding account.
  payment({ amountMinor: 7000, stripeProcessor: "BACKUP", providerAccount: null, stripeConnectedAccountId: "acct_backup" }),
  // Not money: unfinished and failed checkouts never count.
  payment({ amountMinor: 9900, status: "PENDING" }),
  payment({ amountMinor: 9900, status: "FAILED" }),
  // Sterling, never mixed with euro. One on a first Stripe account known by its label.
  payment({ currency: "gbp", amountMinor: 1700, providerAccount: null, stripeConnectedAccountId: "acct_launch_gbp" }),
  payment({ currency: "GBP", amountMinor: 1850, providerAccount: { label: "Reformed Pilates - Enniskillen" } }),
  payment({
    currency: "gbp",
    amountMinor: 2400,
    providerAccount: { label: "Reformed Pilates - Enniskillen" },
    status: "REFUNDED",
    refunds: [{ id: "rf_gbp", amountMinor: 2400, status: "SUCCEEDED", completedAt: null, requestedAt: new Date("2026-08-25T10:00:00Z") }],
  }),
  // Brought over from the previous booking system.
  payment({ currency: "gbp", amountMinor: 1600, description: "LegitFit Enniskillen: Single Class", providerAccount: null }),
]

const august = buildAccountantExport({
  month: "2026-08",
  timeZone: tz,
  payments,
  stripeAccountLabels: new Map([["acct_launch_gbp", "Enniskillen GBP"]]),
})
assert.deepEqual(august.warnings, [])
assert.deepEqual(august.currencies.map((totals) => totals.currency), ["eur", "gbp"], "each currency on its own")

const eur = august.currencies[0]
// Sales: 1700 + 7000 + 2100 + 1700 (31 Aug local) + 5500 + 10000 + 2000 + 7000 = 37000
assert.deepEqual(eur.sales, { count: 8, minor: 37000 })
// Refunds in August: the July sale (6000) and the part refund (5000).
assert.deepEqual(eur.refunds, { count: 2, minor: 11000 })
assert.equal(eur.netMinor, 26000)
assert.deepEqual(eur.inStudio, { count: 1, minor: 2000 })
assert.equal(eur.vat, null, "no VAT unless CURRENT has set a rate")
assert.deepEqual(
  eur.paidInto.map((place) => [place.label, place.netMinor]),
  [
    ["Your Stripe account: Shapecrest - Donegal Town", 1700 + 7000 + 2100 + 1700 + 5500 + 10000 - 6000 - 5000],
    ["CURRENT's holding account (CURRENT pays this over to you)", 7000],
    ["Taken in the studio (cash or card machine)", 2000],
  ]
)

const gbp = august.currencies[1]
assert.deepEqual(gbp.sales, { count: 4, minor: 1700 + 1850 + 2400 + 1600 })
assert.deepEqual(gbp.refunds, { count: 1, minor: 2400 })
assert.deepEqual(
  gbp.paidInto.map((place) => place.label),
  [
    "Your Stripe account: Enniskillen GBP",
    "Your Stripe account: Reformed Pilates - Enniskillen",
    "Your previous booking system (brought over to CURRENT)",
  ]
)

// Every breakdown adds back to the month's totals, and the transaction list is the same money.
for (const totals of august.currencies) {
  const events = august.events.filter((event) => event.currency === totals.currency)
  assert.equal(events.reduce((sum, event) => sum + event.amountMinor, 0), totals.netMinor, `${totals.currency}: transactions add up to net sales`)
  assert.equal(totals.paidInto.reduce((sum, place) => sum + place.netMinor, 0), totals.netMinor, `${totals.currency}: paid-into adds up to net sales`)
  assert.equal(totals.sales.minor - totals.refunds.minor, totals.netMinor)
  for (const event of events) assert.equal(accountantMonthOf(event.at, tz), "2026-08", "only August money in August")
}

// Across every month, the export accounts for each cash payment and refund exactly once.
{
  const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]
  const cash = payments.filter((p) => ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status))
  for (const currency of ["eur", "gbp"]) {
    const inCurrency = cash.filter((p) => p.currency.toLowerCase() === currency)
    const expectedSales = inCurrency.reduce((sum, p) => sum + (p.amountMinor ?? p.amount), 0)
    const expectedRefunds = inCurrency.reduce((sum, p) => sum + accountantRefundsFor(p).reduce((total, r) => total + r.minor, 0), 0)
    let sales = 0
    let refunds = 0
    for (const month of months) {
      const totals = buildAccountantExport({ month, timeZone: tz, payments }).currencies.find((row) => row.currency === currency)
      sales += totals?.sales.minor ?? 0
      refunds += totals?.refunds.minor ?? 0
    }
    assert.equal(sales, expectedSales, `${currency}: every sale in exactly one month`)
    assert.equal(refunds, expectedRefunds, `${currency}: every refund in exactly one month`)
  }
  const july = buildAccountantExport({ month: "2026-07", timeZone: tz, payments })
  assert.deepEqual(july.currencies.find((row) => row.currency === "eur")?.sales, { count: 1, minor: 6000 }, "the refunded July sale stays in July")
  const september = buildAccountantExport({ month: "2026-09", timeZone: tz, payments })
  assert.deepEqual(september.currencies.find((row) => row.currency === "eur")?.sales, { count: 1, minor: 1700 }, "00:10 on 1 September is September")
}

// --- VAT only where CURRENT has set a rate -----------------------------------------------------
{
  const withVat = buildAccountantExport({ month: "2026-08", timeZone: tz, payments, vatRates: { eur: 13.5, gbp: null } })
  const eurVat = withVat.currencies[0].vat
  // Prices include VAT: 26000 × 13.5 / 113.5 = 3092.51 → 3093 cents.
  assert.deepEqual(eurVat, { ratePercent: 13.5, minor: 3093, exVatMinor: 26000 - 3093 })
  assert.equal(withVat.currencies[1].vat, null)
  const twenty = buildAccountantExport({ month: "2026-08", timeZone: tz, payments, vatRates: { gbp: 20 } })
  assert.deepEqual(twenty.currencies[1].vat, { ratePercent: 20, minor: Math.round((5150 * 20) / 120), exVatMinor: 5150 - Math.round((5150 * 20) / 120) })
}

// --- CSV: plain numbers, no product or customer names, formulas cannot run ----------------------
{
  const withBom = buildAccountantExportCsv(august, "=Studio")
  assert.ok(withBom.startsWith("\uFEFF"), "starts with a byte-order mark so Excel reads accents")
  const csv = withBom.slice(1)
  const lines = csv.trim().split("\r\n")
  assert.equal(lines[0], '"Section","Date","Type","Currency","Count","Amount","Paid into","Reference","Note"')
  assert.ok(lines.includes('"Month total","August 2026","Sales","EUR",8,370.00,"","","\'=Studio"'), "totals row, with a formula-safe studio name")
  assert.ok(lines.includes('"Month total","August 2026","Refunds","EUR",2,-110.00,"","",""'))
  assert.ok(lines.includes('"Month total","August 2026","Net sales","EUR",,260.00,"","",""'))
  assert.ok(lines.includes('"Month total","August 2026","Of which taken in the studio","EUR",1,20.00,"","","Included in sales above"'))
  assert.ok(lines.includes('"Month total","August 2026","VAT","EUR",,,"","","Not set up"'))
  const transactions = lines.filter((line) => line.startsWith('"Transaction"'))
  assert.equal(transactions.length, august.events.length)
  assert.ok(transactions.some((line) => line.includes('"Refund","EUR",,-60.00')), "the July sale's refund is listed in August")
  assert.ok(!csv.includes("Membership"), "no product names in the export")
  const csvTotal = transactions
    .filter((line) => line.includes('"EUR"'))
    .reduce((sum, line) => sum + Math.round(Number(line.split(",")[5]) * 100), 0)
  assert.equal(csvTotal, eur.netMinor, "the CSV's transactions add up to the net sales it states")
}

// --- Switches and wiring ------------------------------------------------------------------------
for (const key of ["staff.vatRateEur", "staff.vatRateGbp"] as const) {
  const feature = getStudioFeatureDefinition(key)
  assert.ok(feature && feature.type === "choice" && feature.default === "none" && !feature.planned, `${key} starts with no VAT`)
}
const loaderSource = readFileSync("src/lib/reporting/accountant-export-loader.ts", "utf8")
assert.match(loaderSource, /staff\.vatRateEur/)
assert.match(loaderSource, /staff\.vatRateGbp/)
const studioRoute = readFileSync("src/app/api/studio/reports/accountant/route.ts", "utf8")
assert.match(studioRoute, /session\.user\.role !== "OWNER"/)
assert.match(studioRoute, /requireStudioFeatureGate\(studioId, "reportsEnabled", "Reports"\)/)
const reportsPage = readFileSync("src/app/(dashboard)/studio/reports/page.tsx", "utf8")
assert.match(reportsPage, /<AccountancyReportsLink \/>/, "Reports shows the accountancy link")
assert.match(
  readFileSync("src/components/accountancy/reports-link.tsx", "utf8"),
  /href="\/studio\/reports\/accountant"/,
  "Reports still links to the export while the Accountancy tab is off"
)
assert.match(readFileSync("src/app/demo/reports/page.tsx", "utf8"), /href="\/demo\/reports\/accountant"/, "the demo copy links to its own export")


// --- Accounting lives under Commerce, not in Reports (12 Nov 2026) --------------------------------
{
  const nav = readFileSync("src/components/layout/nav-config.ts", "utf8")
  const commerce = nav.slice(nav.indexOf('title: "Commerce"'), nav.indexOf('title: "Growth"'))
  assert.match(commerce, /\{ href: "\/studio\/accounting", label: "Accounting", icon: Calculator \}/, "Accounting is in the Commerce group")
  const sidebar = readFileSync("src/components/layout/sidebar.tsx", "utf8")
  assert.match(sidebar, /if \(link\.href === "\/studio\/accounting"\) return moduleAccess\.accountingEnabled === true/, "hidden unless the studio has Accounting")
  assert.match(sidebar, /accountingEnabled: data\?\.accountingEnabled === true/, "off unless the server says on")
  const shell = readFileSync("src/lib/studio-shell-context.ts", "utf8")
  assert.match(shell, /role === "OWNER" && !isDemoSession \? isAccountancyOn\(studioId\)/, "only owners, never the demo")
  assert.match(shell, /const accountingEnabled = accountancyOn && modules\.reportsEnabled/, "and only while Reports is on, as before the move")
  assert.match(shell, /accountingEnabled: false,/, "off by default")
  assert.match(readFileSync("src/app/demo/layout-client.tsx", "utf8"), /\.filter\(\(link\) => link\.href !== "\/studio\/accounting"\)/, "the demo menu has no Accounting")
  const page = readFileSync("src/app/(dashboard)/studio/accounting/page.tsx", "utf8")
  assert.match(page, /session\?\.user\?\.role !== "OWNER"/, "the page itself is owner-only")
  assert.match(page, /if \(!accountancyOn \|\| !modules\.reportsEnabled\)/, "and only with Accounting and Reports both on")
  // What actually keeps teachers and the demo out of every /studio page, this one included.
  const studioLayout = readFileSync("src/app/(dashboard)/studio/layout.tsx", "utf8")
  // The sign-in page, now carrying the page they asked for so they come back to it (polish round 2).
  assert.match(studioLayout, /session\.user\.role !== "OWNER"\) \{\s*redirect\(await signInPathForCurrentPage\(\)\)/, "non-owners are sent to sign in")
  assert.match(studioLayout, /if \(session\.user\.isDemoSession\) \{\s*redirect\("\/demo"\)/, "demo sessions are sent to the demo")
  assert.match(
    readFileSync("next.config.ts", "utf8"),
    /\{ source: "\/studio\/reports\/accountancy", destination: "\/studio\/accounting", permanent: false \}/,
    "the old address is a real redirect, so #receipts survives"
  )
  assert.match(readFileSync("src/app/(dashboard)/studio/reports/accountancy/page.tsx", "utf8"), /redirect\("\/studio\/accounting"\)/, "the old address forwards")
  const reportsLink = readFileSync("src/components/accountancy/reports-link.tsx", "utf8")
  assert.doesNotMatch(reportsLink, /accountancy"|\/studio\/accounting/, "Reports no longer links to Accounting")
  assert.doesNotMatch(readFileSync("src/components/accountancy/accountancy-page.tsx", "utf8"), /Back to reports/, "Accounting does not send the owner to Reports")
}

console.log("Accountant export logic passed")

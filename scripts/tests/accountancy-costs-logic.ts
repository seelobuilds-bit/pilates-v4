import assert from "node:assert/strict"
import type { AccountingBusiness } from "../../src/lib/accountancy/businesses"
import {
  type PaidCostLike,
  type RegularCostLike,
  costVatMinor,
  costsByMonth,
  expandRegularCosts,
  findCoveringExpense,
  nextDueDate,
  regularCostDates,
  upcomingRegularCosts,
} from "../../src/lib/accountancy/costs"
import { buildCostsCsv } from "../../src/lib/accountancy/costs-csv"
import { locationsForBusiness, parseExpenseInput, parseRegularCostInput } from "../../src/lib/accountancy/costs-input"
import type { AccountancyBusinessMonth } from "../../src/lib/accountancy/month-summary"
import { buildAccountancySummary, incomeSourceFor, monthsBetween, profitAndVat, type SummaryPayment } from "../../src/lib/accountancy/summary-logic"
import { combineBusinessMonths, sourceShares, vatLinesForYear, vatPeriodsForYear } from "../../src/lib/accountancy/summary-totals"

// Costs, VAT and profit (Reports > Accountancy, Nov 2026). Regular costs like rent count every
// month they fall due unless a paid cost covers them; profit and VAT follow each business's own
// sales VAT rate; euro and sterling are never added together.

const cost = (overrides: Partial<RegularCostLike>): RegularCostLike => ({
  id: "rent",
  name: "Rent",
  payee: "Main Street Properties",
  category: "RENT",
  method: "STANDING_ORDER",
  amountMinor: 85_000,
  currency: "eur",
  vatRatePercent: null,
  frequency: "MONTHLY",
  startDate: "2026-01-31",
  endDate: null,
  isActive: true,
  ...overrides,
})

const paid = (overrides: Partial<PaidCostLike>): PaidCostLike => ({
  id: "e1",
  date: "2026-02-28",
  amountMinor: 85_000,
  vatMinor: null,
  vatRatePercent: null,
  currency: "eur",
  category: "RENT",
  recurringCostId: "rent",
  ...overrides,
})

// --- Occurrence dates -----------------------------------------------------------------------------
// The 31st falls on the last day of shorter months, including 29 Feb in a leap year.
assert.deepEqual(regularCostDates(cost({}), "2026-01-01", "2026-05-31"), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"])
assert.deepEqual(regularCostDates(cost({ startDate: "2027-12-31" }), "2028-02-01", "2028-03-31"), ["2028-02-29", "2028-03-31"])
// Yearly from 29 Feb lands on 28 Feb in normal years.
assert.deepEqual(regularCostDates(cost({ frequency: "YEARLY", startDate: "2024-02-29" }), "2024-01-01", "2028-12-31"), [
  "2024-02-29",
  "2025-02-28",
  "2026-02-28",
  "2027-02-28",
  "2028-02-29",
])
// Every three months keeps the day.
assert.deepEqual(regularCostDates(cost({ frequency: "QUARTERLY", startDate: "2026-01-15" }), "2026-03-01", "2026-12-31"), ["2026-04-15", "2026-07-15", "2026-10-15"])
// Four-weekly = every 28 days, so 13 payments a year, two of them in one month.
const fourWeekly = regularCostDates(cost({ frequency: "FOUR_WEEKLY", startDate: "2026-01-02" }), "2026-01-01", "2026-12-31")
assert.equal(fourWeekly.length, 13)
assert.deepEqual(fourWeekly.slice(0, 3), ["2026-01-02", "2026-01-30", "2026-02-27"])
assert.deepEqual(fourWeekly.filter((date) => date.startsWith("2026-01")), ["2026-01-02", "2026-01-30"])
assert.deepEqual(fourWeekly.slice(-2), ["2026-11-06", "2026-12-04"])
// Weekly and fortnightly, starting the window mid-way.
assert.deepEqual(regularCostDates(cost({ frequency: "WEEKLY", startDate: "2026-11-02" }), "2026-11-10", "2026-11-30"), ["2026-11-16", "2026-11-23", "2026-11-30"])
assert.deepEqual(regularCostDates(cost({ frequency: "FORTNIGHTLY", startDate: "2026-11-02" }), "2026-11-01", "2026-12-01"), ["2026-11-02", "2026-11-16", "2026-11-30"])
// Nothing before the first payment; nothing after the end date; a stopped cost with no end date never counts.
assert.deepEqual(regularCostDates(cost({ startDate: "2026-03-31" }), "2026-01-01", "2026-03-30"), [])
assert.deepEqual(regularCostDates(cost({ endDate: "2026-03-30" }), "2026-01-01", "2026-12-31"), ["2026-01-31", "2026-02-28"])
assert.deepEqual(regularCostDates(cost({ endDate: "2026-03-31", isActive: false }), "2026-01-01", "2026-12-31"), ["2026-01-31", "2026-02-28", "2026-03-31"])
assert.deepEqual(regularCostDates(cost({ isActive: false }), "2026-01-01", "2026-12-31"), [])
// Prisma Date values work the same as strings.
assert.deepEqual(regularCostDates(cost({ startDate: new Date("2026-01-31T00:00:00Z") }), "2026-02-01", "2026-02-28"), ["2026-02-28"])
assert.equal(nextDueDate(cost({}), "2026-11-04"), "2026-11-30")
assert.equal(nextDueDate(cost({ endDate: "2026-10-31", isActive: false }), "2026-11-04"), null)

// --- Coverage -------------------------------------------------------------------------------------
const rent = cost({})
// Monthly: any linked cost in the same month covers it, whatever the day.
assert.equal(findCoveringExpense(rent, "2026-02-28", [paid({ date: "2026-02-03" })])?.id, "e1")
assert.equal(findCoveringExpense(rent, "2026-03-31", [paid({ date: "2026-02-03" })]), null)
assert.equal(findCoveringExpense(rent, "2026-02-28", [paid({ recurringCostId: "other" })]), null)
assert.equal(findCoveringExpense(rent, "2026-02-28", [paid({ recurringCostId: null })]), null)
// Weekly: within 3 days either side, the closest wins.
const cleaner = cost({ id: "clean", frequency: "WEEKLY", startDate: "2026-11-02", amountMinor: 6_000 })
assert.equal(findCoveringExpense(cleaner, "2026-11-09", [paid({ id: "a", date: "2026-11-12", recurringCostId: "clean" })])?.id, "a")
assert.equal(findCoveringExpense(cleaner, "2026-11-09", [paid({ id: "a", date: "2026-11-13", recurringCostId: "clean" })]), null)
assert.equal(
  findCoveringExpense(cleaner, "2026-11-09", [paid({ id: "far", date: "2026-11-06", recurringCostId: "clean" }), paid({ id: "near", date: "2026-11-10", recurringCostId: "clean" })])?.id,
  "near"
)
// A covered payment is marked, the rest count by themselves.
const novemberCleans = expandRegularCosts({ costs: [cleaner], expenses: [paid({ id: "p", date: "2026-11-08", recurringCostId: "clean", amountMinor: 7_000 })], from: "2026-11-01", to: "2026-11-30" })
assert.deepEqual(novemberCleans.map((o) => [o.date, o.coveredByExpenseId]), [["2026-11-02", null], ["2026-11-09", "p"], ["2026-11-16", null], ["2026-11-23", null], ["2026-11-30", null]])

// --- VAT inside a cost ----------------------------------------------------------------------------
assert.equal(costVatMinor({ amountMinor: 12_300, vatMinor: null, vatRatePercent: 23 }), 2_300)
assert.equal(costVatMinor({ amountMinor: 12_300, vatMinor: 2_000, vatRatePercent: 23 }), 2_000, "the receipt's VAT wins")
assert.equal(costVatMinor({ amountMinor: 12_000, vatMinor: null, vatRatePercent: 20 }), 2_000)
assert.equal(costVatMinor({ amountMinor: 12_000, vatMinor: null, vatRatePercent: null }), 0)

// --- Upcoming costs -------------------------------------------------------------------------------
const upcoming = upcomingRegularCosts({
  costs: [rent, cleaner, cost({ id: "rates", name: "Rates", frequency: "QUARTERLY", startDate: "2026-09-15", amountMinor: 30_000 })],
  expenses: [paid({ id: "nov-rent", date: "2026-11-01" })],
  from: "2026-11-04",
  days: 30,
})
// Rent on the 30th is already paid for November (and December's is on the 31st); the cleaner is
// weekly; rates fall on 15 Dec, outside the 30 days (4 Nov to 3 Dec).
assert.deepEqual(
  upcoming.map((o) => `${o.date} ${o.cost.id}`),
  ["2026-11-09 clean", "2026-11-16 clean", "2026-11-23 clean", "2026-11-30 clean"]
)
const upcomingNoRentPaid = upcomingRegularCosts({ costs: [rent], expenses: [], from: "2026-11-04" })
assert.deepEqual(upcomingNoRentPaid.map((o) => o.date), ["2026-11-30"])

// --- Costs by month -------------------------------------------------------------------------------
const monthly = costsByMonth({
  months: ["2026-10", "2026-11"],
  costs: [rent, cost({ id: "insurance", name: "Insurance", currency: "gbp", category: "INSURANCE", amountMinor: 12_000, vatRatePercent: 20, startDate: "2026-01-05" })],
  expenses: [
    paid({ id: "oct-rent", date: "2026-10-30", amountMinor: 90_000 }),
    paid({ id: "printer", date: "2026-11-02", recurringCostId: null, category: "SUPPLIES", amountMinor: 24_600, vatRatePercent: 23 }),
  ],
  countUpTo: "2026-11-04",
})
const octEur = monthly.get("eur|2026-10")!
assert.equal(octEur.grossMinor, 90_000, "October rent counts once, at the amount actually paid")
const novEur = monthly.get("eur|2026-11")!
assert.equal(novEur.grossMinor, 24_600, "November rent (30th) is not due yet on the 4th")
assert.equal(novEur.vatMinor, 4_600)
assert.equal(monthly.get("gbp|2026-10")!.grossMinor, 12_000, "sterling insurance stays in its own currency")
assert.equal(monthly.get("gbp|2026-10")!.vatMinor, 2_000)
assert.equal(monthly.get("gbp|2026-11"), undefined, "insurance due on the 5th doesn't count yet on the 4th")
assert.equal(monthly.get("eur|2026-10")!.byCategory.get("RENT")!.grossMinor, 90_000)

// --- Profit and VAT -------------------------------------------------------------------------------
// VAT registered (13.5% on sales): €11,350 net sales hold €1,350 VAT; €1,230 costs hold €230 VAT.
assert.deepEqual(profitAndVat({ netSalesMinor: 1_135_000, salesVatRatePercent: 13.5, costsGrossMinor: 123_000, costsVatMinor: 23_000 }), {
  salesVatMinor: 135_000,
  profitMinor: 1_000_000 - 100_000,
  vatToPayMinor: 112_000,
})
// Not registered: costs count in full, no VAT to pay.
assert.deepEqual(profitAndVat({ netSalesMinor: 1_135_000, salesVatRatePercent: null, costsGrossMinor: 123_000, costsVatMinor: 23_000 }), {
  salesVatMinor: null,
  profitMinor: 1_012_000,
  vatToPayMinor: null,
})
// More VAT on costs than on sales = VAT to get back.
assert.equal(profitAndVat({ netSalesMinor: 12_000, salesVatRatePercent: 20, costsGrossMinor: 120_000, costsVatMinor: 20_000 }).vatToPayMinor, -18_000)

// --- Income sources -------------------------------------------------------------------------------
assert.equal(incomeSourceFor({ origin: "BOOKING", paidIntoKind: "own_account" }), "classes")
assert.equal(incomeSourceFor({ origin: "CREDIT_PURCHASE", paidIntoKind: "current_holding" }), "class_packs")
assert.equal(incomeSourceFor({ origin: "MEMBERSHIP", paidIntoKind: "in_studio" }), "in_studio")
assert.equal(incomeSourceFor({ origin: "MEMBERSHIP", paidIntoKind: "previous_system" }), "previous_system")
assert.equal(incomeSourceFor({ origin: "TAP_TO_PAY", paidIntoKind: "own_account" }), "other")
assert.equal(incomeSourceFor({ origin: "BOOKING", paidIntoKind: "own_account", isEvent: true }), "events")
assert.equal(incomeSourceFor({ origin: "BOOKING", paidIntoKind: "in_studio", isEvent: true }), "in_studio")
assert.deepEqual(monthsBetween("2025-11", "2026-02"), ["2025-11", "2025-12", "2026-01", "2026-02"])
assert.deepEqual(monthsBetween("2026-02", "2025-11"), [])

// --- Whole summary: two businesses, never mixed ----------------------------------------------------
const businesses: AccountingBusiness[] = [
  { key: "gbp", currency: "gbp", name: "Reformed - Enniskillen", vatCountry: "UK", locationIds: ["enn"], locationNames: ["Enniskillen"] },
  { key: "eur", currency: "eur", name: "Shapecrest - Donegal Town", vatCountry: "IE", locationIds: ["don"], locationNames: ["Donegal Town"] },
]
const payment = (overrides: Partial<SummaryPayment>): SummaryPayment => ({
  id: "p",
  amount: 0,
  amountMinor: 0,
  currency: "eur",
  status: "SUCCEEDED",
  origin: "BOOKING",
  collectionMethod: "ONLINE",
  stripeProcessor: "PRIMARY",
  stripeConnectedAccountId: null,
  description: null,
  settledAt: new Date("2026-10-10T10:00:00Z"),
  createdAt: new Date("2026-10-10T10:00:00Z"),
  refundedAmount: null,
  refundedAt: null,
  reference: null,
  providerAccount: null,
  refunds: [],
  ...overrides,
})
const summary = buildAccountancySummary({
  businesses,
  months: ["2026-10", "2026-11"],
  timeZone: "Europe/Dublin",
  payments: [
    payment({ id: "eur-class", amountMinor: 11_350 }),
    payment({
      id: "eur-pack",
      origin: "CREDIT_PURCHASE",
      amountMinor: 11_350,
      status: "PARTIALLY_REFUNDED",
      refunds: [{ id: "r1", amountMinor: 2_270, status: "SUCCEEDED", completedAt: new Date("2026-11-02T09:00:00Z"), requestedAt: new Date("2026-11-02T09:00:00Z") }],
    }),
    // A September sale refunded in October: only October gets the refund, September isn't asked for.
    payment({
      id: "eur-sept",
      amountMinor: 5_000,
      status: "REFUNDED",
      settledAt: new Date("2026-09-20T10:00:00Z"),
      createdAt: new Date("2026-09-20T10:00:00Z"),
      refunds: [{ id: "r0", amountMinor: 5_000, status: "SUCCEEDED", completedAt: new Date("2026-10-03T09:00:00Z"), requestedAt: new Date("2026-10-03T09:00:00Z") }],
    }),
    payment({ id: "eur-retreat", amountMinor: 20_000, isEvent: true, settledAt: new Date("2026-11-03T10:00:00Z") }),
    payment({ id: "gbp-member", currency: "gbp", origin: "MEMBERSHIP", amountMinor: 12_000 }),
    // 23:30 UTC on 31 Oct is 31 Oct in Dublin (GMT): October.
    payment({ id: "gbp-cash", currency: "gbp", origin: "BOOKING", collectionMethod: "EXTERNAL", amountMinor: 1_200, settledAt: new Date("2026-10-31T23:30:00Z") }),
  ],
  costs: [cost({ id: "rent", startDate: "2026-01-01", amountMinor: 50_000 })],
  expenses: [paid({ id: "gbp-ins", currency: "gbp", date: "2026-10-05", recurringCostId: null, category: "INSURANCE", amountMinor: 6_000, vatRatePercent: 20 })],
  wages: [{ month: "2026-10", currency: "gbp", people: 2, hours: 40, basePayMinor: 50_000, holidayPayMinor: 0, employerCostMinor: 5_000, totalMinor: 55_000 }],
  vatRates: { eur: 13.5, gbp: null },
  today: "2026-11-04",
})
const row = (key: string, month: string) => summary.rows.find((r) => r.businessKey === key && r.month === month)!
const eurOct = row("eur", "2026-10")
assert.equal(eurOct.income.netMinor, 22_700 - 5_000)
assert.equal(eurOct.income.refundsMinor, 5_000)
assert.deepEqual(eurOct.income.sources.map((s) => [s.key, s.netMinor]), [["classes", 11_350 - 5_000], ["class_packs", 11_350]])
assert.equal(eurOct.income.vatMinor, 2_105, "13.5% inside €177.00")
assert.equal(eurOct.costs.grossMinor, 50_000, "euro rent only; no sterling insurance or wages")
assert.equal(eurOct.profitMinor, 17_700 - 2_105 - 50_000)
assert.equal(eurOct.vatToPayMinor, 2_105)
const eurNov = row("eur", "2026-11")
assert.deepEqual(eurNov.income.sources.map((s) => [s.key, s.netMinor]), [["events", 20_000], ["class_packs", -2_270]], "a refund reduces the source of its payment")
assert.equal(eurNov.costs.grossMinor, 50_000, "rent on the 1st is due by the 4th")
const gbpOct = row("gbp", "2026-10")
assert.equal(gbpOct.income.netMinor, 13_200)
assert.deepEqual(gbpOct.income.sources.map((s) => s.key), ["memberships", "in_studio"])
assert.equal(gbpOct.income.vatMinor, null)
assert.equal(gbpOct.costs.grossMinor, 61_000)
assert.equal(gbpOct.costs.wagesMinor, 55_000)
assert.equal(gbpOct.costs.vatMinor, 1_000)
assert.equal(gbpOct.profitMinor, 13_200 - 61_000, "not VAT registered: costs count with their VAT")
assert.equal(gbpOct.vatToPayMinor, null)
assert.ok(summary.rows.every((r) => r.currency === r.businessKey))

// Adding up months: fine within one business, refused across currencies.
const eurTotals = combineBusinessMonths([eurOct, eurNov])!
assert.equal(eurTotals.income.netMinor, 17_700 + 20_000 - 2_270)
assert.deepEqual(eurTotals.income.sources.map((s) => [s.key, s.netMinor]), [["classes", 6_350], ["class_packs", 9_080], ["events", 20_000]])
assert.equal(eurTotals.profitMinor, eurOct.profitMinor + eurNov.profitMinor)
assert.throws(() => combineBusinessMonths([eurOct, gbpOct] as AccountancyBusinessMonth[]), /can't be added together/)
assert.equal(combineBusinessMonths([gbpOct])!.vatToPayMinor, null)
assert.deepEqual(sourceShares([{ netMinor: 300 }, { netMinor: 100 }, { netMinor: -50 }]), [75, 25, 0])

// --- VAT periods ----------------------------------------------------------------------------------
const irish = vatPeriodsForYear("IE", 2026)
assert.equal(irish.length, 6)
assert.deepEqual(irish[1], { key: "2026-03", label: "Mar–Apr 2026", months: ["2026-03", "2026-04"] })
const uk = vatPeriodsForYear("UK", 2026)
assert.equal(uk.length, 4)
assert.deepEqual(uk[3].months, ["2026-10", "2026-11", "2026-12"])
// VAT lines: per month, or per period; a period still running is marked, later ones are left out.
const eurMonths = summary.rows.filter((r) => r.businessKey === "eur")
assert.deepEqual(vatLinesForYear(eurMonths, { vatCountry: "IE", year: 2026, byPeriod: false }).map((l) => l.label), ["Oct 2026", "Nov 2026"])
const eurPeriods = vatLinesForYear(eurMonths, { vatCountry: "IE", year: 2026, byPeriod: true })
assert.deepEqual(eurPeriods.map((l) => [l.label, l.partial]), [["Sep–Oct 2026", true], ["Nov–Dec 2026", true]])
assert.equal(eurPeriods[1].totals.vatToPayMinor, eurNov.vatToPayMinor)
assert.deepEqual(vatLinesForYear(eurMonths, { vatCountry: "UK", year: 2026, byPeriod: true }).map((l) => l.label), ["Oct–Dec 2026"])

// --- Typed input ----------------------------------------------------------------------------------
const context = { businesses, locations: [{ id: "enn", name: "Enniskillen" }, { id: "don", name: "Donegal Town" }] }
const good = parseRegularCostInput(
  { name: " Rent ", currency: "EUR", locationId: "don", amount: "850,00", vatRatePercent: "23", frequency: "MONTHLY", startDate: "2026-01-31", category: "RENT", method: "STANDING_ORDER" },
  context
)
assert.ok(good.ok && good.data.amountMinor === 85_000 && good.data.currency === "eur" && good.data.vatRatePercent === 23 && good.data.name === "Rent")
assert.equal(parseRegularCostInput({ name: "Rent", currency: "usd", amount: "1", startDate: "2026-01-01" }, context).ok, false, "not one of the studio's businesses")
assert.equal(parseRegularCostInput({ name: "Rent", currency: "eur", amount: "1", startDate: "2026-01-01", locationId: "enn" }, context).ok, false, "Enniskillen isn't part of the euro business")
assert.equal(parseRegularCostInput({ name: "Rent", currency: "gbp", amount: "1", startDate: "2026-01-01", vatRatePercent: 23 }, context).ok, false, "23% is not a UK rate")
assert.equal(parseRegularCostInput({ name: "Rent", currency: "gbp", amount: "1", startDate: "2026-02-30" }, context).ok, false)
assert.equal(parseRegularCostInput({ name: "Rent", currency: "gbp", amount: "1", startDate: "2026-02-10", endDate: "2026-02-01" }, context).ok, false)
assert.deepEqual(locationsForBusiness(businesses[0], context).map((l) => l.id), ["enn"])
const expense = parseExpenseInput({ date: "2026-11-02", supplier: "Printer shop", currency: "gbp", amount: "120", vatAmount: "20", vatRatePercent: "20" }, context)
assert.ok(expense.ok && expense.data.vatMinor === 2_000 && expense.data.method === "CARD")
assert.equal(parseExpenseInput({ date: "2026-11-02", supplier: "X", currency: "gbp", amount: "10", vatAmount: "11" }, context).ok, false)

// --- Costs spreadsheet ----------------------------------------------------------------------------
const csv = buildCostsCsv({
  businesses,
  lines: [
    { date: "2026-11-02", currency: "gbp", supplier: "=Printer", category: "SUPPLIES", method: "CARD", amountMinor: 12_000, vatMinor: 2_000, regularCostName: null, receiptFileName: "2026-11-02 Supplies - Printer.jpg" },
    { date: "2026-11-01", currency: "eur", supplier: "Main Street Properties", category: "RENT", method: "STANDING_ORDER", amountMinor: 85_000, vatMinor: 0, regularCostName: "Rent", receiptFileName: null, fromRegularCost: true },
  ],
})
const csvLines = csv.replace(/^﻿/, "").trim().split("\r\n")
assert.equal(csvLines.length, 3)
assert.ok(csvLines[1].startsWith('"2026-11-01","Shapecrest - Donegal Town","EUR","Main Street Properties","Rent","Standing order",850.00,0.00,"Rent","","Regular cost, not marked as paid"'))
assert.ok(csvLines[2].includes(`"'=Printer"`), "formula-looking text is made safe")
assert.ok(csvLines[2].includes(",120.00,20.00,"))

console.log("accountancy costs logic: all checks passed")

import { formatMinorAsDecimal } from "../reporting/accountant-export"
import type { AccountingBusiness } from "./businesses"
import type { AccountancySummary } from "./month-summary"
import { loadWageCosts } from "./wages-costs"

// ADAPTER between the accountant's monthly pack and the Costs and Wages tabs, so the pack does not
// depend on how those tabs build their spreadsheets.
//
// TO WIRE AFTER MERGING: when src/lib/accountancy/costs-csv.ts (buildCostsCsv) and wages-csv.ts
// (buildWagesCsv) land, make buildPackCostsCsv / buildPackWagesCsv call them for the month and
// keep the "null when there is nothing" rule. Until then these build a short spreadsheet from the
// shared contracts (loadAccountancySummary / loadWageCosts), which also return nothing until the
// Costs and Wages work lands, so no file is attached.

function csvCell(value: string | number | null) {
  if (value === null) return ""
  if (typeof value === "number") return String(value)
  // Spreadsheet programs run cells that start with = + - @ as formulas.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

function csv(rows: Array<Array<string | number | null>>) {
  return `﻿${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`
}

function businessName(businesses: readonly AccountingBusiness[], currency: string) {
  return businesses.find((business) => business.currency === currency)?.name ?? currency.toUpperCase()
}

/** The month's costs for every business, one row per category; null when there are none. */
export async function buildPackCostsCsv(input: {
  studioId: string
  month: string
  businesses: readonly AccountingBusiness[]
  summary: AccountancySummary
}): Promise<string | null> {
  const rows: Array<Array<string | number | null>> = [["Business", "Currency", "Category", "Amount (incl. VAT)", "VAT inside"]]
  for (const row of input.summary.rows) {
    if (row.month !== input.month) continue
    for (const cost of row.costs.byCategory) {
      if (cost.grossMinor === 0 && cost.vatMinor === 0) continue
      rows.push([
        businessName(input.businesses, row.currency),
        row.currency.toUpperCase(),
        cost.label,
        Number(formatMinorAsDecimal(cost.grossMinor, row.currency)),
        Number(formatMinorAsDecimal(cost.vatMinor, row.currency)),
      ])
    }
  }
  return rows.length > 1 ? csv(rows) : null
}

/** The month's wage costs for every business; null when there are none. */
export async function buildPackWagesCsv(input: {
  studioId: string
  month: string
  businesses: readonly AccountingBusiness[]
}): Promise<string | null> {
  const wageRows = await loadWageCosts(input.studioId, { fromMonth: input.month, toMonth: input.month })
  const rows: Array<Array<string | number | null>> = [
    ["Business", "Currency", "People", "Hours", "Pay", "Holiday pay", "Employer costs", "Total"],
  ]
  for (const row of wageRows) {
    if (row.month !== input.month || row.totalMinor === 0) continue
    const amount = (minor: number) => Number(formatMinorAsDecimal(minor, row.currency))
    rows.push([
      businessName(input.businesses, row.currency),
      row.currency.toUpperCase(),
      row.people,
      row.hours,
      amount(row.basePayMinor),
      amount(row.holidayPayMinor),
      amount(row.employerCostMinor),
      amount(row.totalMinor),
    ])
  }
  return rows.length > 1 ? csv(rows) : null
}

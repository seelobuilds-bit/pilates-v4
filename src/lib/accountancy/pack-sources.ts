import { formatMinorAsDecimal } from "../reporting/accountant-export"
import type { AccountingBusiness } from "./businesses"
import type { AccountancySummary } from "./month-summary"
import { type WageCostRow, loadWageCosts } from "./wages-costs"

// ADAPTER between the accountant's monthly pack and the Costs and Wages tabs, so the pack does not
// depend on how those tabs build their spreadsheets.
//
// TO WIRE AFTER MERGING: when src/lib/accountancy/costs-csv.ts (buildCostsCsv) and wages-csv.ts
// (buildWagesCsv) land, make buildPackCostsCsv / buildPackWagesCsv call them for the month and
// keep the "null when there is nothing" and "one business (currency) per file" rules. Until then
// these build a short spreadsheet from the shared contracts (loadAccountancySummary /
// loadWageCosts), which also return nothing until the Costs and Wages work lands, so no file is
// attached.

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

/** One business's costs for the month, one row per category; null when there are none. */
export async function buildPackCostsCsv(input: {
  studioId: string
  month: string
  business: Pick<AccountingBusiness, "name" | "currency">
  summary: AccountancySummary
}): Promise<string | null> {
  const { business } = input
  const rows: Array<Array<string | number | null>> = [["Business", "Currency", "Category", "Amount (incl. VAT)", "VAT inside"]]
  for (const row of input.summary.rows) {
    if (row.month !== input.month || row.currency !== business.currency) continue
    for (const cost of row.costs.byCategory) {
      if (cost.grossMinor === 0 && cost.vatMinor === 0) continue
      rows.push([
        business.name,
        row.currency.toUpperCase(),
        cost.label,
        Number(formatMinorAsDecimal(cost.grossMinor, row.currency)),
        Number(formatMinorAsDecimal(cost.vatMinor, row.currency)),
      ])
    }
  }
  return rows.length > 1 ? csv(rows) : null
}

/** One business's wage costs for the month (read once per pack); null when there are none. */
export async function loadPackWageRows(studioId: string, month: string): Promise<WageCostRow[]> {
  return loadWageCosts(studioId, { fromMonth: month, toMonth: month })
}

export function buildPackWagesCsv(input: {
  month: string
  business: Pick<AccountingBusiness, "name" | "currency">
  wageRows: readonly WageCostRow[]
}): string | null {
  const { business } = input
  const rows: Array<Array<string | number | null>> = [
    ["Business", "Currency", "People", "Hours", "Pay", "Holiday pay", "Employer costs", "Total"],
  ]
  for (const row of input.wageRows) {
    if (row.month !== input.month || row.currency !== business.currency || row.totalMinor === 0) continue
    const amount = (minor: number) => Number(formatMinorAsDecimal(minor, row.currency))
    rows.push([
      business.name,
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

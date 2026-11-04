import { normalizeCurrencyCode } from "../currency-minor-units"
import { formatMinorAsDecimal } from "../reporting/accountant-export"
import type { AccountingBusiness } from "./businesses"
import { COST_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "./money"

// The month's costs as a spreadsheet file for the accountant (Costs tab download and the monthly
// accountant email). No database here; costs-store.ts loadCostLinesForMonth gives the lines.

export type CostCsvLine = {
  /** YYYY-MM-DD */
  date: string
  currency: string
  supplier: string
  category: string
  method: string
  amountMinor: number
  vatMinor: number
  /** The regular cost this payment belongs to, if any. */
  regularCostName: string | null
  receiptFileName: string | null
  /** True for a regular cost that counts by itself because nobody marked it as paid. */
  fromRegularCost?: boolean
}

function csvText(value: string) {
  // Spreadsheet programs run cells that start with = + - @ as formulas.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

export function buildCostsCsv(input: { lines: readonly CostCsvLine[]; businesses: readonly AccountingBusiness[] }) {
  const businessName = (currency: string) => {
    const code = normalizeCurrencyCode(currency)
    return input.businesses.find((business) => business.currency === code)?.name ?? code.toUpperCase()
  }
  const rows = [
    ["Date", "Business", "Currency", "Paid to", "Type of cost", "How it's paid", "Amount", "VAT included", "Regular cost", "Receipt file", "Note"]
      .map(csvText)
      .join(","),
  ]
  const sorted = [...input.lines].sort((a, b) => a.currency.localeCompare(b.currency) || a.date.localeCompare(b.date) || a.supplier.localeCompare(b.supplier))
  for (const line of sorted) {
    rows.push(
      [
        csvText(line.date),
        csvText(businessName(line.currency)),
        csvText(line.currency.toUpperCase()),
        csvText(line.supplier),
        csvText((COST_CATEGORY_LABELS as Record<string, string>)[line.category] ?? line.category),
        csvText((PAYMENT_METHOD_LABELS as Record<string, string>)[line.method] ?? line.method),
        formatMinorAsDecimal(line.amountMinor, line.currency),
        formatMinorAsDecimal(line.vatMinor, line.currency),
        csvText(line.regularCostName ?? ""),
        csvText(line.receiptFileName ?? ""),
        csvText(line.fromRegularCost ? "Regular cost, not marked as paid" : ""),
      ].join(",")
    )
  }
  // A byte-order mark so Excel on Windows reads accented names as UTF-8.
  return `﻿${rows.join("\r\n")}\r\n`
}

export function costsCsvFileName(studioName: string, month: string) {
  const slug = studioName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "studio"
  return `${slug}-costs-${month}.csv`
}

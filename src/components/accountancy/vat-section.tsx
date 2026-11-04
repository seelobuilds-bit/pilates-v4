"use client"

import { useState } from "react"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import { type VatLine, vatLinesForYear } from "@/lib/accountancy/summary-totals"
import { Card, CardContent } from "@/components/ui/card"
import { ACCOUNTANCY_API, type AccountancySectionProps } from "./types"
import { Choice, EmptyNote, ErrorNote, Loading, type SummaryData, money, useJson, vatToPayLabel } from "./costs/shared"

// Reports > Accountancy > VAT. For each business on its own: VAT on sales minus VAT on costs,
// month by month or by VAT period. Euro and sterling are never added together.

const VIEW_OPTIONS = [
  { value: "period", label: "By VAT period" },
  { value: "month", label: "By month" },
]

function vatRulesText(business: AccountingBusiness) {
  return business.vatCountry === "IE" ? "Irish VAT" : business.vatCountry === "UK" ? "UK VAT" : "No VAT worked out"
}

function Amount({ minor, currency, missing = "Not set" }: { minor: number | null; currency: string; missing?: string }) {
  return minor === null ? <span className="text-gray-400">{missing}</span> : <>{money(minor, currency)}</>
}

function ToPay({ minor, currency }: { minor: number | null; currency: string }) {
  if (minor === null) return <span className="text-gray-400">Not set</span>
  return <span className={minor < 0 ? "text-emerald-700" : "text-gray-900"}>{money(Math.abs(minor), currency)}{minor < 0 ? " back" : ""}</span>
}

function BusinessVat({ business, lines, many, yearText }: { business: AccountingBusiness; lines: VatLine[]; many: boolean; yearText: string }) {
  const currency = business.currency
  const rate = lines[lines.length - 1]?.totals.salesVatRatePercent ?? null
  const totals = lines.reduce(
    (sum, line) => ({
      net: sum.net + line.totals.income.netMinor,
      salesVat: sum.salesVat === null || line.totals.income.vatMinor === null ? null : sum.salesVat + line.totals.income.vatMinor,
      costsVat: sum.costsVat + line.totals.costs.vatMinor,
      toPay: sum.toPay === null || line.totals.vatToPayMinor === null ? null : sum.toPay + line.totals.vatToPayMinor,
    }),
    { net: 0, salesVat: 0 as number | null, costsVat: 0, toPay: 0 as number | null }
  )

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="font-semibold text-gray-900">{many ? business.name : "VAT"}</h3>
            <p className="text-xs text-gray-500">
              {currency.toUpperCase()} · {vatRulesText(business)}
              {rate !== null ? ` · sales at ${rate}%` : ""}
            </p>
          </div>
          {business.vatCountry !== null && lines.length > 0 ? (
            <div className="sm:text-right">
              <p className="text-xs text-gray-500">{totals.toPay !== null ? `${vatToPayLabel(totals.toPay)}, ${yearText.toLowerCase()}` : `VAT on costs, ${yearText.toLowerCase()}`}</p>
              <p className="text-xl font-bold text-gray-900">
                {totals.toPay !== null ? <ToPay minor={totals.toPay} currency={currency} /> : money(totals.costsVat, currency)}
              </p>
            </div>
          ) : null}
        </div>

        {business.vatCountry === null ? (
          <EmptyNote>VAT isn&apos;t worked out for {currency.toUpperCase()} sales. Ask your accountant what applies.</EmptyNote>
        ) : lines.every((line) => line.totals.income.salesMinor === 0 && line.totals.income.refundsMinor === 0 && line.totals.costs.grossMinor === 0) ? (
          <EmptyNote>No sales or costs for this year yet.</EmptyNote>
        ) : (
          <>
            {rate === null ? (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Your sales VAT rate isn&apos;t set yet, so VAT on sales can&apos;t be worked out. Once your accountant confirms the rate, ask CURRENT to set it.
              </p>
            ) : null}

            {/* Phones: one block per period. */}
            <ul className="divide-y divide-gray-100 sm:hidden">
              {lines.map((line) => (
                <li key={line.key} className="space-y-1 py-3 text-sm">
                  <div className="flex justify-between font-medium text-gray-900">
                    <span>
                      {line.label}
                      {line.partial ? <span className="font-normal text-gray-400"> (so far)</span> : null}
                    </span>
                    <span>
                      <ToPay minor={line.totals.vatToPayMinor} currency={currency} />
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>VAT on sales</span>
                    <Amount minor={line.totals.income.vatMinor} currency={currency} />
                  </div>
                  <div className="flex justify-between text-xs text-gray-500">
                    <span>VAT on costs</span>
                    <span>{money(line.totals.costs.vatMinor, currency)}</span>
                  </div>
                </li>
              ))}
            </ul>

            {/* Wider screens: a table. */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100 text-left text-xs text-gray-500">
                    <th className="py-2 pr-3 font-medium">Period</th>
                    <th className="py-2 pr-3 text-right font-medium">Sales after refunds</th>
                    <th className="py-2 pr-3 text-right font-medium">VAT on sales</th>
                    <th className="py-2 pr-3 text-right font-medium">VAT on costs</th>
                    <th className="py-2 text-right font-medium">VAT to pay</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.key} className="border-b border-gray-50">
                      <td className="py-2 pr-3 text-gray-900">
                        {line.label}
                        {line.partial ? <span className="text-gray-400"> (so far)</span> : null}
                      </td>
                      <td className="py-2 pr-3 text-right text-gray-700">{money(line.totals.income.netMinor, currency)}</td>
                      <td className="py-2 pr-3 text-right text-gray-700">
                        <Amount minor={line.totals.income.vatMinor} currency={currency} />
                      </td>
                      <td className="py-2 pr-3 text-right text-gray-700">{money(line.totals.costs.vatMinor, currency)}</td>
                      <td className="py-2 text-right font-medium">
                        <ToPay minor={line.totals.vatToPayMinor} currency={currency} />
                      </td>
                    </tr>
                  ))}
                  <tr className="font-semibold text-gray-900">
                    <td className="py-2 pr-3">{yearText}</td>
                    <td className="py-2 pr-3 text-right">{money(totals.net, currency)}</td>
                    <td className="py-2 pr-3 text-right">
                      <Amount minor={totals.salesVat} currency={currency} />
                    </td>
                    <td className="py-2 pr-3 text-right">{money(totals.costsVat, currency)}</td>
                    <td className="py-2 text-right">
                      <ToPay minor={totals.toPay} currency={currency} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

export function VatSection({ businesses }: AccountancySectionProps) {
  // The server stops at this month, so asking for the whole year is fine.
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [view, setView] = useState("period")
  const { data, error, loading } = useJson<SummaryData>(`${ACCOUNTANCY_API}/summary?from=${year}-01&to=${year}-12`)

  if (businesses.length === 0) {
    return <EmptyNote>Your studio isn&apos;t taking payments yet, so there&apos;s no VAT to show.</EmptyNote>
  }
  if (!data) return error ? <ErrorNote message={error} /> : <Loading text="Working out your VAT..." />

  const currentYear = Number(data.currentMonth.slice(0, 4))
  const shownYear = Number(data.months[0]?.slice(0, 4) ?? year)
  const yearOptions = [currentYear, currentYear - 1, currentYear - 2].map((value) => ({ value: String(value), label: String(value) }))

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="w-full sm:w-36">
          <Choice label="Year" value={String(shownYear)} onChange={(value) => setYear(Number(value))} options={yearOptions} />
        </div>
        <div className="w-full sm:w-48">
          <Choice label="Show" value={view} onChange={setView} options={VIEW_OPTIONS} />
        </div>
      </div>
      <ErrorNote message={error} />
      {loading ? <p className="text-xs text-gray-400">Updating...</p> : null}

      {businesses.map((business) => {
        const rows = data.rows.filter((row) => row.businessKey === business.key)
        const lines = vatLinesForYear(rows, { vatCountry: business.vatCountry, year: shownYear, byPeriod: view === "period" })
        return <BusinessVat key={business.key} business={business} lines={lines} many={businesses.length > 1} yearText={shownYear === currentYear ? "Year so far" : `All of ${shownYear}`} />
      })}

      <p className="text-xs text-gray-500">
        A guide for you and your accountant, not a VAT return. VAT on sales comes from your sales and your sales VAT rate; VAT on costs comes from the costs you&apos;ve added
        here. Irish VAT is usually sent every two months and UK VAT every three, but your dates may be different.
      </p>
    </div>
  )
}

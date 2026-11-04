"use client"

import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import type { AccountancyBusinessMonth } from "@/lib/accountancy/month-summary"
import { combineBusinessMonths, sourceShares } from "@/lib/accountancy/summary-totals"
import { Card, CardContent } from "@/components/ui/card"
import { EmptyNote, money, monthLabel } from "../costs/shared"

// One business on the Overview tab: profit for the period and how it adds up, where the money
// came from, the biggest costs, and (for longer periods) month by month.

function Line({ label, minor, currency, sign, hint }: { label: string; minor: number; currency: string; sign?: "-" | "+"; hint?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <div>
        <p className="text-gray-700">{label}</p>
        {hint ? <p className="text-xs text-gray-400">{hint}</p> : null}
      </div>
      <p className="shrink-0 tabular-nums text-gray-900">
        {sign === "-" && minor !== 0 ? "− " : ""}
        {money(Math.abs(minor), currency)}
      </p>
    </div>
  )
}

export function BusinessOverview({
  business,
  rows,
  many,
  periodLabel,
}: {
  business: AccountingBusiness
  rows: AccountancyBusinessMonth[]
  many: boolean
  periodLabel: string
}) {
  const totals = combineBusinessMonths(rows)
  const currency = business.currency
  const header = (
    <div>
      <h3 className="font-semibold text-gray-900">{many ? business.name : periodLabel}</h3>
      <p className="text-xs text-gray-500">{many ? `${periodLabel} · ${currency.toUpperCase()}` : currency.toUpperCase()}</p>
    </div>
  )
  if (!totals || (totals.income.salesMinor === 0 && totals.income.refundsMinor === 0 && totals.costs.grossMinor === 0)) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-3 p-4 sm:p-5">
          {header}
          <EmptyNote>Nothing yet for this period. Sales show here as they come in; add rent and other costs in the Costs tab.</EmptyNote>
        </CardContent>
      </Card>
    )
  }

  const registered = totals.income.vatMinor !== null
  const otherCosts = totals.costs.grossMinor - totals.costs.wagesMinor - (registered ? totals.costs.vatMinor : 0)
  const shares = sourceShares(totals.income.sources)
  const topCosts = totals.costs.byCategory.filter((category) => category.grossMinor !== 0).slice(0, 5)
  const exVat = (row: AccountancyBusinessMonth) => ({
    sales: row.income.netMinor - (row.income.vatMinor ?? 0),
    costs: row.costs.grossMinor - (registered ? row.costs.vatMinor : 0),
  })

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="space-y-5 p-4 sm:p-5">
        {header}
        {business.vatCountry && !registered ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Your sales VAT rate isn&apos;t set, so these figures include VAT. Once your accountant confirms the rate, ask CURRENT to set it.
          </p>
        ) : null}

        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Profit</p>
            <p className={`text-3xl font-bold ${totals.profitMinor < 0 ? "text-red-600" : "text-gray-900"}`}>
              {totals.profitMinor < 0 ? "− " : ""}
              {money(Math.abs(totals.profitMinor), currency)}
            </p>
            <div className="mt-3 divide-y divide-gray-100">
              <Line
                label="Sales after refunds"
                minor={totals.income.netMinor}
                currency={currency}
                hint={totals.income.refundsMinor ? `${money(totals.income.refundsMinor, currency)} refunded` : undefined}
              />
              {registered ? <Line label="VAT on sales" minor={totals.income.vatMinor ?? 0} currency={currency} sign="-" hint={business.vatCountry === "UK" ? "Owed to HMRC" : "Owed to Revenue"} /> : null}
              <Line label={registered ? "Costs, without VAT" : "Costs"} minor={otherCosts} currency={currency} sign="-" />
              <Line label="Wages" minor={totals.costs.wagesMinor} currency={currency} sign="-" hint={totals.costs.wagesMinor ? undefined : "From the Wages tab"} />
            </div>
          </div>

          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Where your money came from</p>
            {totals.income.sources.length === 0 ? (
              <p className="mt-2 text-sm text-gray-500">No sales in this period.</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {totals.income.sources.map((source, index) => (
                  <li key={source.key} className="space-y-1">
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-gray-700">{source.label}</span>
                      <span className="tabular-nums text-gray-900">{money(source.netMinor, currency)}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-gray-100">
                      <div className="h-1.5 rounded-full bg-violet-500" style={{ width: `${shares[index]}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-gray-400">Sales after refunds, including VAT.</p>
          </div>
        </div>

        {topCosts.length > 0 ? (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Biggest costs</p>
            <div className="mt-2 grid gap-x-6 sm:grid-cols-2">
              {topCosts.map((category) => (
                <div key={category.category} className="flex justify-between gap-3 border-b border-gray-50 py-1.5 text-sm">
                  <span className="text-gray-700">{category.label}</span>
                  <span className="tabular-nums text-gray-900">{money(category.grossMinor, currency)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {rows.length > 1 ? (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Month by month{registered ? ", without VAT" : ""}</p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[22rem] text-sm">
                <thead>
                  <tr className="border-b border-gray-100 text-left text-xs text-gray-500">
                    <th className="py-1.5 pr-3 font-medium">Month</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Sales</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Costs and wages</th>
                    <th className="py-1.5 text-right font-medium">Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rows].reverse().map((row) => {
                    const figures = exVat(row)
                    return (
                      <tr key={row.month} className="border-b border-gray-50">
                        <td className="py-1.5 pr-3 text-gray-900">{monthLabel(row.month, true)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-gray-700">{money(figures.sales, currency)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-gray-700">{money(figures.costs, currency)}</td>
                        <td className={`py-1.5 text-right tabular-nums font-medium ${row.profitMinor < 0 ? "text-red-600" : "text-gray-900"}`}>
                          {money(row.profitMinor, currency)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

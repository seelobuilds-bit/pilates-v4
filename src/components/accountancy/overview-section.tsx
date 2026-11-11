"use client"

import { useEffect, useState } from "react"
import { CalendarClock } from "lucide-react"
import { shiftAccountantMonth } from "@/lib/reporting/accountant-export"
import { Card, CardContent } from "@/components/ui/card"
import { Choice, EmptyNote, ErrorNote, Loading, type SummaryData, businessName, money, monthLabel, shortDate, useJson } from "./costs/shared"
import { BusinessOverview } from "./overview/business-overview"
import { ACCOUNTANCY_API, type AccountancySectionProps } from "./types"

// Reports > Accountancy > Overview. For each business: profit, where the money came from,
// the biggest costs, and the regular costs coming up. Euro and sterling are never added together.

const PERIODS = [
  { value: "this_month", label: "This month so far" },
  { value: "last_month", label: "Last month" },
  { value: "last_3", label: "Last 3 months" },
  { value: "this_year", label: "This year so far" },
  { value: "last_year", label: "Last year" },
] as const

type PeriodKey = (typeof PERIODS)[number]["value"]

function rangeFor(period: PeriodKey, currentMonth: string) {
  const year = Number(currentMonth.slice(0, 4))
  switch (period) {
    case "last_month": {
      const month = shiftAccountantMonth(currentMonth, -1)
      return { from: month, to: month, label: monthLabel(month) }
    }
    case "last_3":
      return { from: shiftAccountantMonth(currentMonth, -2), to: currentMonth, label: "Last 3 months" }
    case "this_year":
      return { from: `${year}-01`, to: currentMonth, label: `${year} so far` }
    case "last_year":
      return { from: `${year - 1}-01`, to: `${year - 1}-12`, label: String(year - 1) }
    default:
      return { from: currentMonth, to: currentMonth, label: `${monthLabel(currentMonth)} so far` }
  }
}

export function OverviewSection({ businesses }: AccountancySectionProps) {
  const [period, setPeriod] = useState<PeriodKey>("this_month")
  // Known after the first answer (this month in the studio's own time zone).
  const [currentMonth, setCurrentMonth] = useState<string | null>(null)
  const range = currentMonth ? rangeFor(period, currentMonth) : null
  // "This month" is what the plain address already answers: asking again with the month spelled out
  // made the server work the same figures out twice every time the tab opened.
  const { data, error, loading } = useJson<SummaryData>(
    range && period !== "this_month" ? `${ACCOUNTANCY_API}/summary?from=${range.from}&to=${range.to}` : `${ACCOUNTANCY_API}/summary`
  )

  useEffect(() => {
    if (data && !currentMonth) setCurrentMonth(data.currentMonth)
  }, [data, currentMonth])

  if (businesses.length === 0) {
    return <EmptyNote>Your studio isn&apos;t taking payments yet, so there&apos;s nothing to show.</EmptyNote>
  }
  if (!data) return error ? <ErrorNote message={error} /> : <Loading text="Working out your figures..." />

  const shown = rangeFor(period, data.currentMonth)
  const many = businesses.length > 1

  return (
    <div className="space-y-5">
      <div className="w-full sm:w-56">
        <Choice label="Period" value={period} onChange={(value) => setPeriod(value as PeriodKey)} options={PERIODS} />
      </div>
      <ErrorNote message={error} />
      {loading ? <p className="text-xs text-gray-400">Updating...</p> : null}

      {businesses.map((business) => (
        <BusinessOverview
          key={business.key}
          business={business}
          rows={data.rows.filter((row) => row.businessKey === business.key)}
          many={many}
          periodLabel={shown.label}
        />
      ))}

      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-3 p-4 sm:p-5">
          <div>
            <h3 className="font-semibold text-gray-900">Costs coming up</h3>
            <p className="text-xs text-gray-500">Regular costs due in the next 30 days that aren&apos;t marked as paid yet.</p>
          </div>
          {data.upcoming.length === 0 ? (
            <EmptyNote>Nothing due in the next 30 days. Add rent, rates and direct debits in the Costs tab to see them here.</EmptyNote>
          ) : (
            <>
              <ul className="divide-y divide-gray-100">
                {data.upcoming.map((row) => (
                  <li key={`${row.costId}-${row.date}`} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <CalendarClock className="h-4 w-4 shrink-0 text-violet-500" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-gray-900">{row.name}</p>
                        <p className="text-xs text-gray-500">
                          {shortDate(row.date)}
                          {many ? ` · ${businessName(businesses, row.currency)}` : ""}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">{money(row.amountMinor, row.currency)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-gray-100 pt-2 text-sm">
                {businesses.map((business) => {
                  const total = data.upcoming.filter((row) => row.currency === business.currency).reduce((sum, row) => sum + row.amountMinor, 0)
                  return total > 0 ? (
                    <p key={business.key} className="font-medium text-gray-900">
                      {many ? `${business.name}: ` : "Total: "}
                      {money(total, business.currency)}
                    </p>
                  ) : null
                })}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-gray-500">
        Sales are counted on the day they were paid and refunds on the day the money went back, as on your monthly statement. Regular costs count once they&apos;re due.
        A guide, not your accounts: your accountant has the final figures.
      </p>
    </div>
  )
}

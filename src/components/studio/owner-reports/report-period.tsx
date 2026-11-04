"use client"

import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { OWNER_REPORT_PRESETS } from "@/lib/owner-report-presets"
import { formatCurrency } from "@/lib/utils"

// Shared by the Refer a friend report and the Affiliate report: the period picker, money in
// words, number tiles and the CSV download button.

export type ReportPeriod = { days: number } | { startDate: string; endDate: string }

export function periodQuery(period: ReportPeriod) {
  const params = new URLSearchParams()
  if ("days" in period) params.set("days", String(period.days))
  else {
    params.set("startDate", period.startDate)
    params.set("endDate", period.endDate)
  }
  return params
}

export function ReportPeriodPicker({
  period,
  onChange,
  custom,
  onCustomChange,
}: {
  period: ReportPeriod
  onChange: (next: ReportPeriod) => void
  custom: { startDate: string; endDate: string }
  onCustomChange: (next: { startDate: string; endDate: string }) => void
}) {
  const isCustom = !("days" in period)
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Period">
        {OWNER_REPORT_PRESETS.map((preset) => {
          const active = "days" in period && period.days === preset.days
          return (
            <button
              key={preset.days}
              type="button"
              onClick={() => onChange({ days: preset.days })}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium ${active ? "border-violet-200 bg-violet-50 text-violet-700" : "border-gray-200 bg-white text-gray-600 hover:text-gray-900"}`}
            >
              {preset.label}
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => custom.startDate && custom.endDate && onChange({ ...custom })}
          className={`rounded-full border px-3 py-1.5 text-sm font-medium ${isCustom ? "border-violet-200 bg-violet-50 text-violet-700" : "border-gray-200 bg-white text-gray-600 hover:text-gray-900"}`}
        >
          Dates
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-gray-500">
        <Input
          type="date"
          aria-label="From"
          className="h-9 w-[9.5rem]"
          value={custom.startDate}
          onChange={(event) => {
            const next = { ...custom, startDate: event.target.value }
            onCustomChange(next)
            if (next.startDate && next.endDate) onChange(next)
          }}
        />
        <span>to</span>
        <Input
          type="date"
          aria-label="To"
          className="h-9 w-[9.5rem]"
          value={custom.endDate}
          onChange={(event) => {
            const next = { ...custom, endDate: event.target.value }
            onCustomChange(next)
            if (next.startDate && next.endDate) onChange(next)
          }}
        />
      </div>
    </div>
  )
}

export function formatMoney(values: Record<string, number> | undefined, fallback = "Nothing") {
  const entries = Object.entries(values || {}).filter(([, amount]) => amount !== 0)
  return entries.length
    ? entries.map(([currency, amount]) => formatCurrency(toMajorCurrencyAmount(amount, currency), currency, "en-IE")).join(" · ")
    : fallback
}

export function formatMinor(amount: number, currency: string) {
  return formatCurrency(toMajorCurrencyAmount(amount, currency), currency, "en-IE")
}

export function formatDay(value: string | null | undefined, timeZone: string) {
  if (!value) return ""
  try {
    return new Intl.DateTimeFormat("en-IE", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(new Date(value))
  } catch {
    return value.slice(0, 10)
  }
}

export function StatTiles({ items }: { items: ReadonlyArray<{ label: string; value: string | number; note?: string }> }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => (
        <Card key={item.label} className="border-0 shadow-sm">
          <CardContent className="p-4">
            <p className="text-2xl font-bold tabular-nums text-gray-900">{item.value}</p>
            <p className="text-xs text-gray-500">{item.label}</p>
            {item.note ? <p className="mt-1 text-[11px] text-gray-400">{item.note}</p> : null}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

/** Opens the report's CSV in a new download (the server makes the file, so long lists are complete). */
export function CsvButton({ href, label = "Download CSV", disabled }: { href: string; label?: string; disabled?: boolean }) {
  return (
    <Button asChild={!disabled} variant="outline" size="sm" disabled={disabled}>
      {disabled ? (
        <span>
          <Download className="mr-2 h-4 w-4" />
          {label}
        </span>
      ) : (
        <a href={href} download>
          <Download className="mr-2 h-4 w-4" />
          {label}
        </a>
      )}
    </Button>
  )
}

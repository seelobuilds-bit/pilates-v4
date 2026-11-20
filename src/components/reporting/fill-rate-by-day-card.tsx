"use client"

import { useState } from "react"
import Link from "next/link"
import { BarChart3, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

// Reports: how full classes are on each day of the week, against the period
// before, and week by week (month by month for long periods).

export const FILL_RATE_DAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

export type FillRateDayView = { day: string; fill: number; classes: number }
export type FillRateOverTimeView = {
  unit: "week" | "month"
  rows: Array<{ label: string; start: string; fill: number; classes: number; days: FillRateDayView[] }>
}

export function normalizeFillRateDays(rows: FillRateDayView[] | null | undefined): FillRateDayView[] {
  const byShortDay = new Map((rows || []).map((row) => [row.day.slice(0, 3), row]))
  return FILL_RATE_DAY_ORDER.map((day) => ({
    day,
    fill: byShortDay.get(day)?.fill ?? 0,
    classes: byShortDay.get(day)?.classes ?? 0,
  }))
}

function clampFill(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)))
}

function ChangeBadge({ current, previous }: { current: FillRateDayView; previous: FillRateDayView | null }) {
  if (!previous || current.classes === 0) return <span className="text-[11px] text-gray-300">&nbsp;</span>
  if (previous.classes === 0) return <span className="text-[11px] font-medium text-gray-400">new</span>
  const change = clampFill(current.fill) - clampFill(previous.fill)
  if (change === 0) return <span className="text-[11px] font-medium text-gray-400">same</span>
  return (
    <span className={`text-[11px] font-semibold ${change > 0 ? "text-emerald-600" : "text-amber-600"}`}>
      {change > 0 ? "▲" : "▼"} {Math.abs(change)}
    </span>
  )
}

function DayBars({
  days,
  previousDays,
  averageFill,
}: {
  days: FillRateDayView[]
  previousDays: FillRateDayView[] | null
  averageFill: number
}) {
  return (
    <div className="grid grid-cols-7 items-end gap-1.5 sm:gap-2">
      {days.map((day, index) => {
        const fill = clampFill(day.fill)
        const previous = previousDays ? previousDays[index] : null
        const previousFill = previous && previous.classes > 0 ? clampFill(previous.fill) : null
        const isAboveAvg = fill >= averageFill
        return (
          <div key={day.day} className="flex min-w-0 flex-col items-center gap-1">
            <span className="text-xs font-semibold tabular-nums text-gray-900">{day.classes > 0 ? `${fill}%` : "–"}</span>
            <ChangeBadge current={day} previous={previous} />
            <div className="relative flex h-28 w-full items-end rounded-md bg-gray-100">
              {day.classes > 0 ? (
                <div
                  className={`w-full rounded-md ${isAboveAvg ? "bg-emerald-500" : "bg-amber-500"}`}
                  style={{ height: `${Math.max(fill, 3)}%` }}
                  title={`${day.day}: ${fill}% full across ${day.classes} classes`}
                />
              ) : null}
              {previousFill !== null ? (
                <div
                  className="absolute inset-x-0 border-t-2 border-gray-800"
                  style={{ bottom: `${Math.max(previousFill, 1)}%` }}
                  title={`${day.day} before: ${previousFill}% full across ${previous?.classes} classes`}
                />
              ) : null}
            </div>
            <div className="text-center leading-tight">
              <p className="text-xs font-medium text-gray-700">{day.day}</p>
              <p className="text-[11px] text-gray-400">{day.classes} cls</p>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function cellClass(fill: number, classes: number, averageFill: number) {
  if (classes === 0) return "text-gray-300"
  return fill >= averageFill ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"
}

function OverTimeGrid({ overTime, averageFill }: { overTime: FillRateOverTimeView; averageFill: number }) {
  const firstColumn = overTime.unit === "week" ? "Week of" : "Month"
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full border-separate border-spacing-0.5 text-[11px] tabular-nums sm:text-xs">
        <thead className="sticky top-0 bg-white">
          <tr className="text-gray-500">
            <th className="py-1 pr-1 text-left font-medium">{firstColumn}</th>
            {FILL_RATE_DAY_ORDER.map((day) => (
              <th key={day} className="py-1 text-center font-medium">
                {day}
              </th>
            ))}
            <th className="py-1 pl-1 text-center font-semibold text-gray-700">All</th>
          </tr>
        </thead>
        <tbody>
          {overTime.rows.map((row) => {
            const days = normalizeFillRateDays(row.days)
            return (
              <tr key={row.start}>
                <td className="whitespace-nowrap py-1 pr-1 text-gray-600">{row.label}</td>
                {days.map((day) => (
                  <td
                    key={day.day}
                    className={`rounded py-1.5 text-center ${cellClass(day.fill, day.classes, averageFill)}`}
                    title={
                      day.classes > 0
                        ? `${day.day}, ${firstColumn.toLowerCase()} ${row.label}: ${clampFill(day.fill)}% full across ${day.classes} classes`
                        : `No classes on ${day.day}`
                    }
                  >
                    {day.classes > 0 ? `${clampFill(day.fill)}%` : "–"}
                  </td>
                ))}
                <td className="py-1.5 pl-1 text-center font-semibold text-gray-900">
                  {row.classes > 0 ? `${clampFill(row.fill)}%` : "–"}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function FillRateByDayCard({
  byDay,
  byDayPrevious,
  overTime,
  averageFill,
  previousLabel,
  scheduleHref,
}: {
  byDay: FillRateDayView[]
  byDayPrevious: FillRateDayView[] | null
  overTime: FillRateOverTimeView | null
  averageFill: number
  /** How the earlier period reads in a sentence: "the 30 days before". */
  previousLabel: string
  scheduleHref: string
}) {
  const [view, setView] = useState<"days" | "over-time">("days")
  const days = normalizeFillRateDays(byDay)
  const previousDays = byDayPrevious ? normalizeFillRateDays(byDayPrevious) : null
  const hasData = days.some((day) => day.classes > 0)
  const previousLoaded = previousDays !== null
  const hasPrevious = Boolean(previousDays?.some((day) => day.classes > 0))
  const canShowOverTime = Boolean(overTime && overTime.rows.length > 0)
  const overTimeLabel = overTime?.unit === "month" ? "Month by month" : "Week by week"
  const showingOverTime = view === "over-time" && canShowOverTime

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-gray-900">Class Fill Rate by Day</h3>
          <Link href={scheduleHref}>
            <Button variant="ghost" size="sm" className="text-violet-600">
              View Schedule
              <ExternalLink className="ml-1 h-3 w-3" />
            </Button>
          </Link>
        </div>
        {hasData && canShowOverTime ? (
          <div className="mb-4 inline-flex rounded-lg bg-gray-100 p-0.5 text-xs font-medium" role="tablist">
            {(
              [
                ["days", "Average"],
                ["over-time", overTimeLabel],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={view === value}
                onClick={() => setView(value)}
                className={`rounded-md px-3 py-1.5 transition-colors ${
                  view === value ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}

        {!hasData ? (
          <div className="flex h-48 flex-col items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50 text-center">
            <BarChart3 className="mb-2 h-5 w-5 text-gray-400" />
            <p className="text-sm font-medium text-gray-700">No class fill data yet</p>
            <p className="mt-1 text-xs text-gray-500">Classes with attendance will appear here.</p>
          </div>
        ) : showingOverTime && overTime ? (
          <>
            <OverTimeGrid overTime={overTime} averageFill={averageFill} />
            <p className="mt-3 text-xs text-gray-500">
              Each box is how full that day&apos;s classes were. Green is at or above your average ({averageFill}%), amber
              is below.
            </p>
          </>
        ) : (
          <>
            <DayBars days={days} previousDays={hasPrevious ? previousDays : null} averageFill={averageFill} />
            {previousLoaded ? (
              <p className="mt-3 text-xs text-gray-500">
                {hasPrevious
                  ? `The dark line is ${previousLabel}. ▲ and ▼ show the change in points.`
                  : `No classes in ${previousLabel} to compare with.`}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  )
}

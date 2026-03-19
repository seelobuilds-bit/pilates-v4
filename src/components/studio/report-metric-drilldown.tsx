"use client"

import { useEffect, useMemo, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { formatCurrency } from "@/lib/utils"

export type ReportMetricDrilldownKey =
  | "revenue"
  | "bookings"
  | "uniqueClients"
  | "newClients"
  | "classes"
  | "attendance"
  | "fillRate"
  | "lateCancellationCount"
  | "lateCancellationRevenueKept"

export type ReportMetricSeriesPoint = {
  date: string
  revenue: number
  bookings: number
  classes: number
  attendance: number
  fillRate: number
  uniqueClients: number
  newClients: number
  lateCancellationCount: number
  lateCancellationRevenueKept: number
}

const METRIC_COPY: Record<
  ReportMetricDrilldownKey,
  { title: string; description: string; format: "currency" | "number" | "percent" }
> = {
  revenue: {
    title: "Revenue Trend",
    description: "Track how booked revenue moved across the selected range.",
    format: "currency",
  },
  bookings: {
    title: "Bookings Trend",
    description: "See how many live bookings landed across the selected range.",
    format: "number",
  },
  uniqueClients: {
    title: "Unique Clients Trend",
    description: "Unique booked clients grouped across the selected range.",
    format: "number",
  },
  newClients: {
    title: "New Clients Trend",
    description: "Client acquisition across the selected range.",
    format: "number",
  },
  classes: {
    title: "Classes Trend",
    description: "How many classes were scheduled across the selected range.",
    format: "number",
  },
  attendance: {
    title: "Attendance Trend",
    description: "Attended bookings grouped across the selected range.",
    format: "number",
  },
  fillRate: {
    title: "Fill Rate Trend",
    description: "Average fill rate across the selected range.",
    format: "percent",
  },
  lateCancellationCount: {
    title: "Late Cancellation Trend",
    description: "Non-refundable late cancellations across the selected range.",
    format: "number",
  },
  lateCancellationRevenueKept: {
    title: "Late Cancellation Revenue Trend",
    description: "Revenue kept from non-refundable late cancellations.",
    format: "currency",
  },
}

type Granularity = "day" | "week" | "month" | "year"

function startOfWeek(value: Date) {
  const next = new Date(value)
  const day = next.getDay()
  const diff = day === 0 ? -6 : 1 - day
  next.setDate(next.getDate() + diff)
  next.setHours(0, 0, 0, 0)
  return next
}

function startOfMonth(value: Date) {
  const next = new Date(value)
  next.setDate(1)
  next.setHours(0, 0, 0, 0)
  return next
}

function startOfYear(value: Date) {
  const next = new Date(value)
  next.setMonth(0, 1)
  next.setHours(0, 0, 0, 0)
  return next
}

function formatLabel(date: Date, granularity: Granularity) {
  switch (granularity) {
    case "year":
      return date.getFullYear().toString()
    case "month":
      return date.toLocaleDateString("en-US", { month: "short", year: "numeric" })
    case "week":
      return `Week of ${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
    default:
      return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
  }
}

function metricValue(point: ReportMetricSeriesPoint, metric: ReportMetricDrilldownKey) {
  return point[metric]
}

function formatMetricValue(
  value: number,
  format: "currency" | "number" | "percent",
  currency: string
) {
  if (format === "currency") return formatCurrency(value, currency)
  if (format === "percent") return `${value}%`
  return value.toLocaleString()
}

export function ReportMetricDrilldown(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  metric: ReportMetricDrilldownKey | null
  series: ReportMetricSeriesPoint[]
  currency: string
  defaultStartDate?: string | null
  defaultEndDate?: string | null
}) {
  const { open, onOpenChange, metric, series, currency, defaultStartDate, defaultEndDate } = props
  const [granularity, setGranularity] = useState<Granularity>("day")
  const [startDate, setStartDate] = useState(defaultStartDate || series[0]?.date || "")
  const [endDate, setEndDate] = useState(
    defaultEndDate || series[series.length - 1]?.date || series[0]?.date || ""
  )

  useEffect(() => {
    if (!open) return
    setStartDate(defaultStartDate || series[0]?.date || "")
    setEndDate(defaultEndDate || series[series.length - 1]?.date || series[0]?.date || "")
    setGranularity("day")
  }, [defaultEndDate, defaultStartDate, open, series])

  const metricCopy = metric ? METRIC_COPY[metric] : null

  const filteredSeries = useMemo(() => {
    if (!metric) return []
    return series.filter((point) => {
      if (startDate && point.date < startDate) return false
      if (endDate && point.date > endDate) return false
      return true
    })
  }, [endDate, metric, series, startDate])

  const aggregatedSeries = useMemo(() => {
    if (!metric) return []
    const buckets = new Map<
      string,
      {
        label: string
        value: number
        count: number
      }
    >()

    for (const point of filteredSeries) {
      const currentDate = new Date(`${point.date}T00:00:00`)
      const bucketStart =
        granularity === "year"
          ? startOfYear(currentDate)
          : granularity === "month"
            ? startOfMonth(currentDate)
            : granularity === "week"
              ? startOfWeek(currentDate)
              : currentDate
      const key = bucketStart.toISOString().slice(0, 10)
      const existing = buckets.get(key) || {
        label: formatLabel(bucketStart, granularity),
        value: 0,
        count: 0,
      }
      existing.value += metricValue(point, metric)
      existing.count += 1
      buckets.set(key, existing)
    }

    const averageMetrics = new Set<ReportMetricDrilldownKey>(["fillRate"])
    return Array.from(buckets.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, bucket]) => ({
        date: key,
        label: bucket.label,
        value:
          averageMetrics.has(metric) && bucket.count > 0
            ? Math.round((bucket.value / bucket.count) * 10) / 10
            : Math.round(bucket.value * 100) / 100,
      }))
  }, [filteredSeries, granularity, metric])

  const maxValue = aggregatedSeries.reduce((max, point) => Math.max(max, point.value), 0)
  const totalValue = aggregatedSeries.reduce((sum, point) => sum + point.value, 0)
  const averageValue =
    aggregatedSeries.length > 0 ? Math.round((totalValue / aggregatedSeries.length) * 10) / 10 : 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-6xl overflow-hidden p-0">
        <div className="flex h-full max-h-[88vh] flex-col">
          <DialogHeader className="border-b border-gray-100 px-6 py-5">
            <DialogTitle>{metricCopy?.title || "Metric Trend"}</DialogTitle>
            {metricCopy ? <p className="text-sm text-gray-500">{metricCopy.description}</p> : null}
          </DialogHeader>

          <div className="grid min-h-0 flex-1 gap-0 lg:grid-cols-[280px_minmax(0,1fr)]">
            <div className="min-h-0 space-y-4 overflow-y-auto border-b border-gray-100 px-6 py-5 lg:border-b-0 lg:border-r">
            <Card className="border-0 shadow-sm">
              <CardContent className="space-y-4 p-4">
                <div>
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">View</p>
                  <Select value={granularity} onValueChange={(value) => setGranularity(value as Granularity)}>
                    <SelectTrigger className="mt-2">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="day">Days</SelectItem>
                      <SelectItem value="week">Weeks</SelectItem>
                      <SelectItem value="month">Months</SelectItem>
                      <SelectItem value="year">Years</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-3">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">From</p>
                    <Input className="mt-2" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">To</p>
                    <Input className="mt-2" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    setStartDate(defaultStartDate || series[0]?.date || "")
                    setEndDate(defaultEndDate || series[series.length - 1]?.date || "")
                    setGranularity("day")
                  }}
                >
                  Reset Range
                </Button>
              </CardContent>
            </Card>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
              <Card className="border-0 shadow-sm">
                <CardContent className="p-4">
                  <p className="text-sm text-gray-500">Total</p>
                  <p className="mt-1 text-2xl font-bold text-gray-900">
                    {metricCopy
                      ? formatMetricValue(totalValue, metricCopy.format, currency)
                      : totalValue.toLocaleString()}
                  </p>
                </CardContent>
              </Card>
              <Card className="border-0 shadow-sm">
                <CardContent className="p-4">
                  <p className="text-sm text-gray-500">Average per {granularity}</p>
                  <p className="mt-1 text-2xl font-bold text-gray-900">
                    {metricCopy
                      ? formatMetricValue(averageValue, metricCopy.format, currency)
                      : averageValue.toLocaleString()}
                  </p>
                </CardContent>
              </Card>
            </div>
            </div>

            <div className="min-h-0 space-y-4 overflow-y-auto px-6 py-5">
              <Card className="border-0 shadow-sm">
                <CardContent className="p-4">
                {aggregatedSeries.length === 0 ? (
                  <div className="flex min-h-[280px] items-center justify-center rounded-xl border border-dashed border-gray-200 bg-gray-50 text-sm text-gray-500">
                    No trend data for this range yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <div className="grid min-h-[320px] min-w-[720px] grid-cols-[repeat(auto-fit,minmax(72px,1fr))] items-end gap-4">
                      {aggregatedSeries.map((point) => {
                        const height = maxValue > 0 ? Math.max(16, Math.round((point.value / maxValue) * 240)) : 16
                        return (
                          <div key={`${point.date}-${point.label}`} className="flex flex-col items-center gap-2">
                            <span className="text-center text-[11px] font-medium text-gray-500">
                              {metricCopy
                                ? formatMetricValue(point.value, metricCopy.format, currency)
                                : point.value.toLocaleString()}
                            </span>
                            <div className="flex h-[240px] w-full items-end rounded-2xl bg-gray-50 px-2 pb-2">
                              <div
                                className="w-full rounded-xl bg-[var(--studio-primary,#7c3aed)]"
                                style={{ height }}
                              />
                            </div>
                            <span className="text-center text-[11px] text-gray-500">{point.label}</span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                </CardContent>
              </Card>

              {aggregatedSeries.length > 0 ? (
                <Card className="border-0 shadow-sm">
                  <CardContent className="space-y-2 p-4">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-gray-900">Most recent points</p>
                      <p className="text-xs uppercase tracking-[0.18em] text-gray-400">Latest {Math.min(6, aggregatedSeries.length)}</p>
                    </div>
                    {aggregatedSeries.slice(-6).reverse().map((point) => (
                      <div
                        key={`row-${point.date}-${point.label}`}
                        className="flex items-center justify-between rounded-xl border border-gray-100 bg-white px-4 py-3"
                      >
                        <p className="text-sm font-medium text-gray-700">{point.label}</p>
                        <p className="text-sm font-semibold text-gray-900">
                          {metricCopy
                            ? formatMetricValue(point.value, metricCopy.format, currency)
                            : point.value.toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ) : null}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

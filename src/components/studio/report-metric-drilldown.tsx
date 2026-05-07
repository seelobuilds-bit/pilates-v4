"use client"

import { useEffect, useId, useMemo, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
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
    title: "Non-refundable Cancellation Trend",
    description: "Non-refundable late cancellations grouped by class date across the selected range.",
    format: "number",
  },
  lateCancellationRevenueKept: {
    title: "Non-refundable Revenue Kept Trend",
    description: "Revenue kept from non-refundable late cancellations grouped by class date.",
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
      return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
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
  const gradientId = useId().replace(/:/g, "")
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

  const totalValue = aggregatedSeries.reduce((sum, point) => sum + point.value, 0)
  const averageValue =
    aggregatedSeries.length > 0 ? Math.round((totalValue / aggregatedSeries.length) * 10) / 10 : 0
  const highestPoint = aggregatedSeries.reduce(
    (max, point) => (point.value > max.value ? point : max),
    aggregatedSeries[0] || null
  )
  const latestPoint = aggregatedSeries[aggregatedSeries.length - 1] || null
  const maxValue = Math.max(...aggregatedSeries.map((point) => point.value), 0)

  const chartGeometry = useMemo(() => {
    const width = Math.max(720, aggregatedSeries.length * 96)
    const height = 320
    const padding = { top: 24, right: 24, bottom: 40, left: 20 }
    const innerWidth = width - padding.left - padding.right
    const innerHeight = height - padding.top - padding.bottom

    const points = aggregatedSeries.map((point, index) => {
      const x =
        aggregatedSeries.length === 1
          ? padding.left + innerWidth / 2
          : padding.left + (index / (aggregatedSeries.length - 1)) * innerWidth
      const y =
        maxValue <= 0
          ? padding.top + innerHeight
          : padding.top + innerHeight - (point.value / maxValue) * innerHeight
      return { ...point, x, y }
    })

    const linePath = points
      .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
      .join(" ")

    const areaPath =
      points.length > 0
        ? `${linePath} L ${points[points.length - 1].x} ${padding.top + innerHeight} L ${points[0].x} ${padding.top + innerHeight} Z`
        : ""

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
      y: padding.top + innerHeight - innerHeight * fraction,
      value: Math.round(maxValue * fraction * 100) / 100,
    }))

    return { width, height, padding, innerHeight, points, linePath, areaPath, gridLines }
  }, [aggregatedSeries, maxValue])
  const labelStep = aggregatedSeries.length <= 8 ? 1 : Math.ceil(aggregatedSeries.length / 6)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-6xl overflow-hidden p-0">
        <div className="flex max-h-[88vh] flex-col">
          <DialogHeader className="border-b border-gray-100 px-5 py-5 sm:px-6">
            <DialogTitle>{metricCopy?.title || "Metric Trend"}</DialogTitle>
            {metricCopy ? <p className="text-sm text-gray-500">{metricCopy.description}</p> : null}
          </DialogHeader>

          <div className="space-y-5 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            <Card className="border-0 shadow-sm">
              <CardContent className="grid gap-4 p-4 md:grid-cols-4">
                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">View</p>
                  <Select value={granularity} onValueChange={(value) => setGranularity(value as Granularity)}>
                    <SelectTrigger>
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
                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">From</p>
                  <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">To</p>
                  <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
                <div className="rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3">
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">Points</p>
                  <p className="mt-2 text-2xl font-semibold text-gray-900">{aggregatedSeries.length}</p>
                </div>
              </CardContent>
            </Card>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                {
                  label: "Total",
                  value: metricCopy ? formatMetricValue(totalValue, metricCopy.format, currency) : totalValue.toLocaleString(),
                },
                {
                  label: `Average per ${granularity}`,
                  value: metricCopy ? formatMetricValue(averageValue, metricCopy.format, currency) : averageValue.toLocaleString(),
                },
                {
                  label: "Highest point",
                  value:
                    highestPoint && metricCopy
                      ? `${formatMetricValue(highestPoint.value, metricCopy.format, currency)}`
                      : highestPoint
                        ? highestPoint.value.toLocaleString()
                        : "N/A",
                },
                {
                  label: "Latest point",
                  value:
                    latestPoint && metricCopy
                      ? `${formatMetricValue(latestPoint.value, metricCopy.format, currency)}`
                      : latestPoint
                        ? latestPoint.value.toLocaleString()
                        : "N/A",
                },
              ].map((item, index) => (
                <Card
                  key={item.label}
                  className={`border shadow-sm ${index === 0 ? "border-gray-200 bg-[linear-gradient(180deg,rgba(124,58,237,0.08),rgba(255,255,255,0.95))]" : "border-gray-100 bg-white"}`}
                >
                  <CardContent className="p-4">
                    <p className="text-sm text-gray-500">{item.label}</p>
                    <p className="mt-2 text-2xl font-semibold text-gray-900">{item.value}</p>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card className="border-0 shadow-sm">
              <CardContent className="p-4 sm:p-5">
                {aggregatedSeries.length === 0 ? (
                  <div className="flex min-h-[320px] items-center justify-center rounded-2xl border border-dashed border-gray-200 bg-gray-50 text-sm text-gray-500">
                    No trend data for this range yet.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-[linear-gradient(180deg,rgba(255,255,255,0.98),rgba(248,250,252,0.98))] pb-2">
                      <div style={{ minWidth: chartGeometry.width }}>
                        <svg
                          viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                          className="h-[320px] w-full"
                          role="img"
                          aria-label={metricCopy?.title || "Metric trend chart"}
                        >
                          <defs>
                            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                              <stop offset="0%" stopColor="var(--studio-primary, #7c3aed)" stopOpacity="0.22" />
                              <stop offset="100%" stopColor="var(--studio-primary, #7c3aed)" stopOpacity="0.02" />
                            </linearGradient>
                          </defs>

                          {chartGeometry.gridLines.map((line, index) => (
                            <g key={index}>
                              <line
                                x1={chartGeometry.padding.left}
                                x2={chartGeometry.width - chartGeometry.padding.right}
                                y1={line.y}
                                y2={line.y}
                                stroke="#e5e7eb"
                                strokeDasharray={index === chartGeometry.gridLines.length - 1 ? "0" : "4 6"}
                              />
                              <text
                                x={chartGeometry.padding.left + 6}
                                y={line.y - 6}
                                className="fill-gray-400 text-[11px]"
                              >
                                {metricCopy
                                  ? formatMetricValue(line.value, metricCopy.format, currency)
                                  : line.value.toLocaleString()}
                              </text>
                            </g>
                          ))}

                          {chartGeometry.areaPath ? (
                            <path d={chartGeometry.areaPath} fill={`url(#${gradientId})`} />
                          ) : null}

                          {chartGeometry.linePath ? (
                            <path
                              d={chartGeometry.linePath}
                              fill="none"
                              stroke="var(--studio-primary, #7c3aed)"
                              strokeWidth="4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          ) : null}

                          {chartGeometry.points.map((point, index) => (
                            <g key={`${point.date}-${point.label}`}>
                              <circle
                                cx={point.x}
                                cy={point.y}
                                r="5"
                                fill="white"
                                stroke="var(--studio-primary, #7c3aed)"
                                strokeWidth="3"
                              />
                              {index % labelStep === 0 || index === chartGeometry.points.length - 1 ? (
                                <text
                                  x={point.x}
                                  y={chartGeometry.height - 12}
                                  textAnchor="middle"
                                  className="fill-gray-500 text-[11px]"
                                >
                                  {point.label}
                                </text>
                              ) : null}
                            </g>
                          ))}
                        </svg>
                      </div>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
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
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

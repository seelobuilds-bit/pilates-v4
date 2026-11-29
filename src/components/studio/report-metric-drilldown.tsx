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
import {
  aggregateReportMetricDrilldownSeries,
  type ReportMetricDrilldownGranularity,
} from "@/lib/reporting/drilldown-aggregation"
import { humanizeCode } from "@/lib/plain-words"

/** "2026-11-29" -> "Sat 29 Nov 2026". The day is already the studio's own day. */
function formatDrilldownDay(value: string | null | undefined) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return value || "—"
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12))
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(date).replace(",", "")
}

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

type DrilldownSeriesPoint = {
  date: string
  value: number
}

type DrilldownRow = {
  id: string
  label: string
  secondaryLabel: string | null
  date: string | null
  value: number
  status?: string | null
  statusLabel?: string | null
  metadata?: Record<string, string | number | boolean | null>
}

type RemoteDrilldown = {
  metric: {
    id: ReportMetricDrilldownKey
    label: string
    format: "currency" | "number" | "percent"
  }
  summary: {
    value: number
    rowCount: number
  }
  series: DrilldownSeriesPoint[]
  rows: DrilldownRow[]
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

function formatCompactMetricValue(
  value: number,
  format: "currency" | "number" | "percent",
  currency: string
) {
  if (format === "percent") return `${Math.round(value)}%`
  const compactValue =
    Math.abs(value) >= 1_000
      ? new Intl.NumberFormat("en", {
          notation: "compact",
          maximumFractionDigits: 1,
        }).format(value)
      : Number.isInteger(value)
        ? value.toLocaleString()
        : value.toFixed(1)

  if (format !== "currency") return compactValue

  const symbol = new Intl.NumberFormat("en", {
    style: "currency",
    currency: currency || "usd",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })
    .formatToParts(0)
    .find((part) => part.type === "currency")?.value

  return `${symbol || currency.toUpperCase()}${compactValue}`
}

function niceAxisMax(value: number, format: "currency" | "number" | "percent") {
  if (format === "percent") return Math.min(100, Math.max(10, Math.ceil(value / 10) * 10))
  if (value <= 0) return 1

  const exponent = Math.floor(Math.log10(value))
  const magnitude = 10 ** exponent
  const normalized = value / magnitude
  const niceNormalized = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10
  return niceNormalized * magnitude
}

export function ReportMetricDrilldown(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  metric: ReportMetricDrilldownKey | null
  series: ReportMetricSeriesPoint[]
  currency: string
  defaultStartDate?: string | null
  defaultEndDate?: string | null
  reportQuery?: string
}) {
  const { open, onOpenChange, metric, series, currency, defaultStartDate, defaultEndDate, reportQuery } = props
  const gradientId = useId().replace(/:/g, "")
  const [granularity, setGranularity] = useState<ReportMetricDrilldownGranularity>("day")
  const [startDate, setStartDate] = useState(defaultStartDate || series[0]?.date || "")
  const [endDate, setEndDate] = useState(
    defaultEndDate || series[series.length - 1]?.date || series[0]?.date || ""
  )
  const [remoteDrilldown, setRemoteDrilldown] = useState<RemoteDrilldown | null>(null)
  const [loadingRemoteDrilldown, setLoadingRemoteDrilldown] = useState(false)
  const [remoteDrilldownError, setRemoteDrilldownError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setStartDate(defaultStartDate || series[0]?.date || "")
    setEndDate(defaultEndDate || series[series.length - 1]?.date || series[0]?.date || "")
    setGranularity("day")
  }, [defaultEndDate, defaultStartDate, open, series])

  const metricCopy = metric ? METRIC_COPY[metric] : null

  useEffect(() => {
    if (!open || !metric || !reportQuery) {
      setRemoteDrilldown(null)
      setRemoteDrilldownError(null)
      setLoadingRemoteDrilldown(false)
      return
    }

    const controller = new AbortController()
    const params = new URLSearchParams(reportQuery)
    if (startDate) {
      params.delete("days")
      params.set("startDate", startDate)
    }
    if (endDate) {
      params.delete("days")
      params.set("endDate", endDate)
    }

    setLoadingRemoteDrilldown(true)
    setRemoteDrilldown(null)
    setRemoteDrilldownError(null)

    fetch(`/api/studio/reports/metrics/${metric}?${params.toString()}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Failed to load report details (${response.status})`)
        }
        return response.json() as Promise<RemoteDrilldown>
      })
      .then((data) => {
        if (data?.metric?.id !== metric) {
          throw new Error("Report detail response did not match the selected metric")
        }
        setRemoteDrilldown(data)
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setRemoteDrilldown(null)
        setRemoteDrilldownError(error instanceof Error ? error.message : "Failed to load report details")
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingRemoteDrilldown(false)
        }
      })

    return () => controller.abort()
  }, [endDate, metric, open, reportQuery, startDate])

  const chartSeries = useMemo<DrilldownSeriesPoint[]>(() => {
    if (!metric) return []
    if (remoteDrilldown?.metric.id === metric) {
      return remoteDrilldown.series
    }

    return series
      .filter((point) => {
        if (startDate && point.date < startDate) return false
        if (endDate && point.date > endDate) return false
        return true
      })
      .map((point) => ({
        date: point.date,
        value: metricValue(point, metric),
      }))
  }, [endDate, metric, remoteDrilldown, series, startDate])

  const aggregatedSeries = useMemo(() => {
    if (!metric) return []
    const averageMetrics = new Set<ReportMetricDrilldownKey>(["fillRate"])
    return aggregateReportMetricDrilldownSeries(
      chartSeries,
      granularity,
      averageMetrics.has(metric) ? "average" : "sum"
    )
  }, [chartSeries, granularity, metric])

  const totalValue = aggregatedSeries.reduce((sum, point) => sum + point.value, 0)
  const summaryValue = remoteDrilldown?.metric.id === metric ? remoteDrilldown.summary.value : totalValue
  const detailRows = remoteDrilldown?.metric.id === metric ? remoteDrilldown.rows : []
  const rowCount = remoteDrilldown?.metric.id === metric ? remoteDrilldown.summary.rowCount : aggregatedSeries.length
  const averageValue =
    aggregatedSeries.length > 0 ? Math.round((totalValue / aggregatedSeries.length) * 10) / 10 : 0
  const highestPoint = aggregatedSeries.reduce(
    (max, point) => (point.value > max.value ? point : max),
    aggregatedSeries[0] || null
  )
  const latestPoint = aggregatedSeries[aggregatedSeries.length - 1] || null
  const maxValue = Math.max(...aggregatedSeries.map((point) => point.value), 0)

  const chartGeometry = useMemo(() => {
    const width = 900
    const height = 360
    const padding = { top: 32, right: 32, bottom: 58, left: 76 }
    const innerWidth = width - padding.left - padding.right
    const innerHeight = height - padding.top - padding.bottom
    const axisMax = niceAxisMax(maxValue, metricCopy?.format || "number")
    const baselineY = padding.top + innerHeight
    const barWidth = Math.max(10, Math.min(42, innerWidth / Math.max(aggregatedSeries.length, 1) * 0.42))

    const points = aggregatedSeries.map((point, index) => {
      const x =
        aggregatedSeries.length === 1
          ? padding.left + innerWidth / 2
          : padding.left + (index / (aggregatedSeries.length - 1)) * innerWidth
      const y =
        maxValue <= 0
          ? baselineY
          : baselineY - (point.value / axisMax) * innerHeight
      return { ...point, x, y }
    })

    const linePath = points
      .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
      .join(" ")

    const areaPath =
      points.length > 0
        ? `${linePath} L ${points[points.length - 1].x} ${baselineY} L ${points[0].x} ${baselineY} Z`
        : ""

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
      y: baselineY - innerHeight * fraction,
      value: Math.round(axisMax * fraction * 100) / 100,
    }))

    return { width, height, padding, baselineY, barWidth, points, linePath, areaPath, gridLines }
  }, [aggregatedSeries, maxValue, metricCopy])
  const labelStep = aggregatedSeries.length <= 6 ? 1 : Math.ceil(aggregatedSeries.length / 5)
  const keyPointIndexes = new Set(
    [0, aggregatedSeries.length - 1, highestPoint ? aggregatedSeries.indexOf(highestPoint) : -1]
      .filter((index) => index >= 0)
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] max-w-6xl overflow-hidden p-0">
        <div className="flex max-h-[88dvh] flex-col">
          <DialogHeader className="border-b border-gray-100 px-5 py-5 sm:px-6">
            <DialogTitle>{metricCopy?.title || "Metric Trend"}</DialogTitle>
            {metricCopy ? <p className="text-sm text-gray-500">{metricCopy.description}</p> : null}
          </DialogHeader>

          <div className="space-y-5 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            <Card className="border-0 shadow-sm">
              <CardContent className="grid gap-4 p-4 md:grid-cols-4">
                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">View</p>
                  <Select
                    value={granularity}
                    onValueChange={(value) => setGranularity(value as ReportMetricDrilldownGranularity)}
                  >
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
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-gray-500">Detail rows</p>
                  <p className="mt-2 text-2xl font-semibold text-gray-900">
                    {loadingRemoteDrilldown ? "..." : rowCount.toLocaleString()}
                  </p>
                </div>
              </CardContent>
            </Card>

            {remoteDrilldownError ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                Detail rows could not be loaded, so the chart is using the current report summary data. {remoteDrilldownError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                {
                  label: "Headline",
                  value: metricCopy ? formatMetricValue(summaryValue, metricCopy.format, currency) : summaryValue.toLocaleString(),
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
                  <div className="flex min-h-[320px] items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50 text-sm text-gray-500">
                    No trend data for this range yet.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-lg border border-gray-200 bg-white p-3 shadow-inner sm:p-4">
                      <div className="mb-3 flex flex-col gap-1 border-b border-gray-100 pb-3 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                          <p className="text-sm font-semibold text-gray-900">{metricCopy?.title || "Metric trend"}</p>
                          <p className="text-xs text-gray-500">
                            {aggregatedSeries.length.toLocaleString()} {granularity} bucket{aggregatedSeries.length === 1 ? "" : "s"}
                          </p>
                        </div>
                        <p className="text-xs text-gray-500">
                          Peak {highestPoint && metricCopy ? formatMetricValue(highestPoint.value, metricCopy.format, currency) : "N/A"}
                        </p>
                      </div>
                      <div className="w-full overflow-x-auto">
                        <svg
                          viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                          className="h-[340px] min-w-[720px] w-full"
                          role="img"
                          aria-label={metricCopy?.title || "Metric trend chart"}
                        >
                          <defs>
                            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                              <stop offset="0%" stopColor="var(--studio-primary, #7c3aed)" stopOpacity="0.18" />
                              <stop offset="100%" stopColor="var(--studio-primary, #7c3aed)" stopOpacity="0.01" />
                            </linearGradient>
                          </defs>

                          {chartGeometry.gridLines.map((line, index) => (
                            <g key={index}>
                              <line
                                x1={chartGeometry.padding.left}
                                x2={chartGeometry.width - chartGeometry.padding.right}
                                y1={line.y}
                                y2={line.y}
                                stroke={index === 0 ? "#d1d5db" : "#eef2f7"}
                                strokeWidth={index === 0 ? "1.5" : "1"}
                              />
                              <text
                                x={chartGeometry.padding.left - 12}
                                y={line.y + 4}
                                textAnchor="end"
                                className="fill-gray-400 text-[11px]"
                              >
                                {metricCopy
                                  ? formatCompactMetricValue(line.value, metricCopy.format, currency)
                                  : line.value.toLocaleString()}
                              </text>
                            </g>
                          ))}

                          <line
                            x1={chartGeometry.padding.left}
                            x2={chartGeometry.padding.left}
                            y1={chartGeometry.padding.top}
                            y2={chartGeometry.baselineY}
                            stroke="#e5e7eb"
                          />

                          {chartGeometry.areaPath ? (
                            <path d={chartGeometry.areaPath} fill={`url(#${gradientId})`} />
                          ) : null}

                          {chartGeometry.points.map((point) => (
                            <rect
                              key={`bar-${point.date}-${point.label}`}
                              x={point.x - chartGeometry.barWidth / 2}
                              y={point.y}
                              width={chartGeometry.barWidth}
                              height={Math.max(0, chartGeometry.baselineY - point.y)}
                              rx="4"
                              fill="var(--studio-primary, #7c3aed)"
                              opacity="0.12"
                            />
                          ))}

                          {chartGeometry.linePath ? (
                            <path
                              d={chartGeometry.linePath}
                              fill="none"
                              stroke="var(--studio-primary, #7c3aed)"
                              strokeWidth="3.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          ) : null}

                          {chartGeometry.points.map((point, index) => (
                            <g key={`${point.date}-${point.label}`}>
                              <circle
                                cx={point.x}
                                cy={point.y}
                                r={keyPointIndexes.has(index) ? "6" : "4"}
                                fill="white"
                                stroke="var(--studio-primary, #7c3aed)"
                                strokeWidth={keyPointIndexes.has(index) ? "3" : "2"}
                              />
                              <title>
                                {point.label}: {metricCopy
                                  ? formatMetricValue(point.value, metricCopy.format, currency)
                                  : point.value.toLocaleString()}
                              </title>
                              {keyPointIndexes.has(index) && point.value > 0 ? (
                                <text
                                  x={point.x}
                                  y={Math.max(chartGeometry.padding.top + 12, point.y - 14)}
                                  textAnchor="middle"
                                  className="fill-gray-700 text-[12px] font-semibold"
                                >
                                  {metricCopy
                                    ? formatCompactMetricValue(point.value, metricCopy.format, currency)
                                    : point.value.toLocaleString()}
                                </text>
                              ) : null}
                              {index % labelStep === 0 || index === chartGeometry.points.length - 1 ? (
                                <text
                                  x={point.x}
                                  y={chartGeometry.height - 18}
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

            <Card className="border-0 shadow-sm">
              <CardContent className="p-0">
                <div className="border-b border-gray-100 px-4 py-4 sm:px-5">
                  <p className="text-sm font-semibold text-gray-900">Detail Rows</p>
                  <p className="mt-1 text-xs text-gray-500">Up to 100 matching rows for the selected range.</p>
                </div>
                {loadingRemoteDrilldown ? (
                  <div className="px-4 py-8 text-center text-sm text-gray-500">Loading detail rows...</div>
                ) : detailRows.length > 0 && metricCopy ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-sm">
                      <thead className="bg-gray-50 text-xs uppercase tracking-[0.14em] text-gray-500">
                        <tr>
                          <th className="px-4 py-3 font-medium">Date</th>
                          <th className="px-4 py-3 font-medium">Item</th>
                          <th className="px-4 py-3 font-medium">Context</th>
                          <th className="px-4 py-3 font-medium">Status</th>
                          <th className="px-4 py-3 text-right font-medium">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {detailRows.map((row) => (
                          <tr key={row.id} className="bg-white">
                            <td className="px-4 py-3 text-gray-600">{formatDrilldownDay(row.date)}</td>
                            <td className="px-4 py-3 font-medium text-gray-900">{row.label}</td>
                            <td className="px-4 py-3 text-gray-600">{row.secondaryLabel || "—"}</td>
                            <td className="px-4 py-3 text-gray-600">{row.statusLabel || (row.status ? humanizeCode(row.status) : "—")}</td>
                            <td className="px-4 py-3 text-right font-semibold text-gray-900">
                              {formatMetricValue(row.value, metricCopy.format, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="px-4 py-8 text-center text-sm text-gray-500">
                    {reportQuery ? "No detail rows for this metric and range yet." : "No detail rows available in this view."}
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

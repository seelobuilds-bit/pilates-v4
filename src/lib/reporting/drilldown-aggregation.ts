import { formatLocalDate } from "../date-locale"

export type ReportMetricDrilldownGranularity = "day" | "week" | "month" | "year"

export type ReportMetricDrilldownAggregationMode = "sum" | "average"

export type ReportMetricDrilldownInputPoint = {
  date: string
  value: number
}

export type ReportMetricDrilldownAggregatedPoint = {
  date: string
  label: string
  value: number
}

function startOfWeek(value: Date) {
  const next = new Date(value)
  const day = next.getUTCDay()
  const diff = day === 0 ? -6 : 1 - day
  next.setUTCDate(next.getUTCDate() + diff)
  next.setUTCHours(0, 0, 0, 0)
  return next
}

function startOfMonth(value: Date) {
  const next = new Date(value)
  next.setUTCDate(1)
  next.setUTCHours(0, 0, 0, 0)
  return next
}

function startOfYear(value: Date) {
  const next = new Date(value)
  next.setUTCMonth(0, 1)
  next.setUTCHours(0, 0, 0, 0)
  return next
}

function bucketStartForGranularity(date: Date, granularity: ReportMetricDrilldownGranularity) {
  if (granularity === "year") return startOfYear(date)
  if (granularity === "month") return startOfMonth(date)
  if (granularity === "week") return startOfWeek(date)
  return date
}

export function formatReportMetricDrilldownLabel(date: Date, granularity: ReportMetricDrilldownGranularity) {
  if (granularity === "year") return date.getUTCFullYear().toString()
  if (granularity === "month") {
    return formatLocalDate(date, { month: "short", timeZone: "UTC", year: "numeric" })
  }
  return formatLocalDate(date, { day: "numeric", month: "short", timeZone: "UTC" })
}

export function aggregateReportMetricDrilldownSeries(
  points: ReportMetricDrilldownInputPoint[],
  granularity: ReportMetricDrilldownGranularity,
  mode: ReportMetricDrilldownAggregationMode = "sum"
): ReportMetricDrilldownAggregatedPoint[] {
  const buckets = new Map<
    string,
    {
      label: string
      value: number
      count: number
    }
  >()

  for (const point of points) {
    const currentDate = new Date(`${point.date}T00:00:00.000Z`)
    if (Number.isNaN(currentDate.getTime())) continue

    const bucketStart = bucketStartForGranularity(currentDate, granularity)
    const key = bucketStart.toISOString().slice(0, 10)
    const existing = buckets.get(key) || {
      label: formatReportMetricDrilldownLabel(bucketStart, granularity),
      value: 0,
      count: 0,
    }
    existing.value += point.value
    existing.count += 1
    buckets.set(key, existing)
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, bucket]) => ({
      date: key,
      label: bucket.label,
      value:
        mode === "average" && bucket.count > 0
          ? Math.round((bucket.value / bucket.count) * 10) / 10
          : Math.round(bucket.value * 100) / 100,
    }))
}

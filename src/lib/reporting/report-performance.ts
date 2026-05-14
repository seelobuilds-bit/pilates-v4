export type ReportPerformanceEntry = {
  name: string
  durationMs: number
}

export type ReportPerformanceTimer = {
  entries: ReportPerformanceEntry[]
  startedAt: number
  now: () => number
}

function sanitizeServerTimingName(name: string) {
  return name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40) || "step"
}

export function createReportPerformanceTimer(now: () => number = Date.now): ReportPerformanceTimer {
  return {
    entries: [],
    startedAt: now(),
    now,
  }
}

export async function timeReportStep<T>(
  timer: ReportPerformanceTimer,
  name: string,
  work: () => Promise<T>
) {
  const startedAt = timer.now()
  try {
    return await work()
  } finally {
    timer.entries.push({
      name,
      durationMs: Math.max(0, Math.round(timer.now() - startedAt)),
    })
  }
}

export function totalReportDurationMs(timer: ReportPerformanceTimer) {
  return Math.max(0, Math.round(timer.now() - timer.startedAt))
}

export function formatReportServerTiming(entries: ReportPerformanceEntry[]) {
  return entries
    .map((entry) => `${sanitizeServerTimingName(entry.name)};dur=${Math.max(0, Math.round(entry.durationMs))}`)
    .join(", ")
}

export function applyReportPerformanceHeaders(
  response: Response,
  timer: ReportPerformanceTimer,
  totalMs = totalReportDurationMs(timer)
) {
  const serverTiming = formatReportServerTiming([
    ...timer.entries,
    { name: "total", durationMs: totalMs },
  ])

  if (serverTiming) {
    response.headers.set("Server-Timing", serverTiming)
  }
  response.headers.set("X-Report-Duration-Ms", String(totalMs))
  return response
}

export function reportPerformanceLogPayload(args: {
  studioId: string
  days: number
  locationId?: string
  currency?: string
  refundMode?: string
  partial?: boolean
  timer: ReportPerformanceTimer
}) {
  const totalMs = totalReportDurationMs(args.timer)
  return {
    scope: "studio-report",
    studioId: args.studioId,
    days: args.days,
    locationId: args.locationId || "all",
    currency: args.currency || "all",
    refundMode: args.refundMode || "net",
    partial: Boolean(args.partial),
    totalMs,
    steps: args.timer.entries.map((entry) => ({
      name: entry.name,
      durationMs: entry.durationMs,
    })),
  }
}

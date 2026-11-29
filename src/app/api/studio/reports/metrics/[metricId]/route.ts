import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
import { loadStudioReportData } from "@/lib/reporting/studio-report-loader"
import {
  addReportTimeZoneToSearchParams,
  resolveStudioReportTimeZone,
} from "@/lib/reporting/studio-report-timezone"
import {
  buildStudioReportMetricDrilldown,
  isStudioReportMetricDrilldownId,
} from "@/lib/reporting/report-metric-drilldown"

const METRIC_CACHE_TTL_MS = 120_000
const MAX_METRIC_RESPONSE_CACHE_ENTRIES = 150
const metricResponseCache = new Map<string, { expiresAt: number; payload?: unknown; promise?: Promise<unknown> }>()

function metricCacheKey(studioId: string, metricId: string, searchParams: URLSearchParams) {
  const params = new URLSearchParams(searchParams.toString())
  params.delete("rid")
  params.delete("attempt")
  return `${studioId}:${metricId}:${params.toString()}`
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ metricId: string }> }
) {
  let session: Awaited<ReturnType<typeof getSession>>
  try {
    session = await getSession()
  } catch (error) {
    console.error("Failed to resolve session for report metric drilldown:", error)
    return NextResponse.json({ error: "Session unavailable" }, { status: 503 })
  }

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { metricId } = await params
  if (!isStudioReportMetricDrilldownId(metricId)) {
    return NextResponse.json({ error: "Unknown report metric" }, { status: 404 })
  }

  const studioId = session.user.studioId
  const disabledResponse = await requireStudioFeatureGate(studioId, "reportsEnabled", "Reports")
  if (disabledResponse) return disabledResponse

  const reportTimeZone = await resolveStudioReportTimeZone(studioId, request.nextUrl.searchParams)
  const cacheSearchParams = addReportTimeZoneToSearchParams(request.nextUrl.searchParams, reportTimeZone)
  const args = buildStudioReportRequestArgs(studioId, request.nextUrl.searchParams, { timeZone: reportTimeZone })
  const cacheKey = metricCacheKey(studioId, metricId, cacheSearchParams)
  const cached = metricResponseCache.get(cacheKey)
  const forceRefresh = request.headers.has("x-force-refresh")
  if (!forceRefresh && cached?.payload && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.payload, { headers: { "x-report-cache": "HIT" } })
  }
  if (!forceRefresh && cached?.promise) {
    const payload = await cached.promise
    return NextResponse.json(payload, { headers: { "x-report-cache": "HIT" } })
  }

  try {
    const promise = loadStudioReportData(args)
      .then((data) =>
        buildStudioReportMetricDrilldown({
          metricId,
          data,
          startDate: args.startDate,
          reportEndDate: args.reportEndDate,
          locationId: args.locationId,
          refundMode: args.refundMode,
          displayCurrency: args.displayCurrency || args.currency,
          timeZone: args.timeZone,
        })
      )
      .then((payload) => withClientNames(studioId, payload))
      .then((payload) => {
        pruneMetricResponseCache()
        metricResponseCache.set(cacheKey, { expiresAt: Date.now() + METRIC_CACHE_TTL_MS, payload })
        return payload
      })
      .catch((error) => {
        metricResponseCache.delete(cacheKey)
        throw error
      })
    metricResponseCache.set(cacheKey, { expiresAt: Date.now() + METRIC_CACHE_TTL_MS, promise })
    const payload = await promise
    return NextResponse.json(payload, { headers: { "x-report-cache": "MISS" } })
  } catch (error) {
    console.error("Failed to load report metric drilldown:", error)
    return NextResponse.json({ error: "Failed to load report metric drilldown" }, { status: 500 })
  }
}

// Rows about one customer show their name, never their record id.
async function withClientNames<T extends { rows: Array<{ label: string; metadata?: Record<string, string | number | boolean | null> }> }>(
  studioId: string,
  payload: T
): Promise<T> {
  const ids = Array.from(
    new Set(
      payload.rows
        .filter((row) => row.label.startsWith("Client ") && typeof row.metadata?.clientId === "string")
        .map((row) => String(row.metadata!.clientId))
    )
  )
  if (ids.length === 0) return payload
  const clients = await db.client
    .findMany({ where: { studioId, id: { in: ids } }, select: { id: true, firstName: true, lastName: true } })
    .catch(() => [])
  const names = new Map(clients.map((client) => [client.id, `${client.firstName || ""} ${client.lastName || ""}`.trim()]))
  return {
    ...payload,
    rows: payload.rows.map((row) => {
      const clientId = typeof row.metadata?.clientId === "string" ? row.metadata.clientId : null
      if (!clientId || !row.label.startsWith("Client ")) return row
      return { ...row, label: names.get(clientId) || "Customer" }
    }),
  }
}

function pruneMetricResponseCache() {
  const now = Date.now()
  for (const [key, entry] of metricResponseCache.entries()) {
    if (!entry.promise && entry.expiresAt <= now) metricResponseCache.delete(key)
  }

  while (metricResponseCache.size >= MAX_METRIC_RESPONSE_CACHE_ENTRIES) {
    const oldestKey = metricResponseCache.keys().next().value
    if (!oldestKey) return
    metricResponseCache.delete(oldestKey)
  }
}

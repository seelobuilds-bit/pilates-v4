import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
import { buildStudioReportResponse } from "@/lib/reporting/studio-report-response"

const REPORT_CACHE_TTL_MS = 120_000
const MAX_REPORT_RESPONSE_CACHE_ENTRIES = 100
const reportResponseCache = new Map<string, { expiresAt: number; payload?: unknown; promise?: Promise<unknown> }>()

function reportCacheKey(studioId: string, searchParams: URLSearchParams) {
  const params = new URLSearchParams(searchParams.toString())
  params.delete("rid")
  params.delete("attempt")
  return `${studioId}:${params.toString()}`
}

export async function GET(request: NextRequest) {
  let session: Awaited<ReturnType<typeof getSession>>
  try {
    session = await getSession()
  } catch (error) {
    console.error("Failed to resolve session for reports:", error)
    return NextResponse.json({ error: "Session unavailable" }, { status: 503 })
  }

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const studioId = session.user.studioId
  const disabledResponse = await requireStudioFeatureGate(studioId, "reportsEnabled", "Reports")
  if (disabledResponse) return disabledResponse

  const cacheKey = reportCacheKey(studioId, request.nextUrl.searchParams)
  const forceRefresh = request.headers.has("x-force-refresh")
  const cached = reportResponseCache.get(cacheKey)
  if (!forceRefresh && cached?.payload && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.payload, { headers: { "x-report-cache": "HIT" } })
  }
  if (!forceRefresh && cached?.promise) {
    const payload = await cached.promise
    return NextResponse.json(payload, { headers: { "x-report-cache": "HIT" } })
  }

  const promise = buildStudioReportResponse(buildStudioReportRequestArgs(studioId, request.nextUrl.searchParams))
    .then((response) => response.json())
    .then((payload) => {
      pruneReportResponseCache()
      reportResponseCache.set(cacheKey, { expiresAt: Date.now() + REPORT_CACHE_TTL_MS, payload })
      return payload
    })
    .catch((error) => {
      reportResponseCache.delete(cacheKey)
      throw error
    })
  reportResponseCache.set(cacheKey, { expiresAt: Date.now() + REPORT_CACHE_TTL_MS, promise })
  const payload = await promise
  return NextResponse.json(payload, { headers: { "x-report-cache": "MISS" } })
}

function pruneReportResponseCache() {
  const now = Date.now()
  for (const [key, entry] of reportResponseCache.entries()) {
    if (!entry.promise && entry.expiresAt <= now) reportResponseCache.delete(key)
  }

  while (reportResponseCache.size >= MAX_REPORT_RESPONSE_CACHE_ENTRIES) {
    const oldestKey = reportResponseCache.keys().next().value
    if (!oldestKey) return
    reportResponseCache.delete(oldestKey)
  }
}

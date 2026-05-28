import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
import { buildStudioReportResponse } from "@/lib/reporting/studio-report-response"

const REPORT_CACHE_TTL_MS = 120_000
const reportResponseCache = new Map<string, { expiresAt: number; payload: unknown }>()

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
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.payload, { headers: { "x-report-cache": "HIT" } })
  }

  const response = await buildStudioReportResponse(buildStudioReportRequestArgs(studioId, request.nextUrl.searchParams))
  const payload = await response.json()
  reportResponseCache.set(cacheKey, { expiresAt: Date.now() + REPORT_CACHE_TTL_MS, payload })
  return NextResponse.json(payload, { headers: { "x-report-cache": "MISS" } })
}

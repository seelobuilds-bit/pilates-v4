import { after, NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
import { createReportRefreshQueue, isPartialReportPayload } from "@/lib/reporting/studio-report-refresh"
import { buildStudioReportResponse } from "@/lib/reporting/studio-report-response"
import {
  addReportTimeZoneToSearchParams,
  resolveStudioReportTimeZone,
} from "@/lib/reporting/studio-report-timezone"
import {
  isReportSnapshotFresh,
  isReportSnapshotUsable,
  readStudioReportSnapshot,
  readStudioReportVersion,
  studioReportSnapshotCacheKey,
  writeStudioReportSnapshot,
} from "@/lib/reporting/studio-report-snapshots"

const REPORT_CACHE_TTL_MS = 120_000
const MAX_REPORT_RESPONSE_CACHE_ENTRIES = 100
const reportResponseCache = new Map<string, { expiresAt: number; payload?: unknown; promise?: Promise<unknown> }>()
// Stale reports are rebuilt one at a time and the function is kept alive until they finish;
// see studio-report-refresh.ts for why (the 12 Nov 2026 connection jam).
const reportRefreshQueue = createReportRefreshQueue()

function reportCacheKey(studioId: string, searchParams: URLSearchParams, reportVersion: number) {
  const params = new URLSearchParams(searchParams.toString())
  params.delete("rid")
  params.delete("attempt")
  return `${studioId}:${reportVersion}:${params.toString()}`
}

async function buildAndCacheReportPayload(
  studioId: string,
  searchParams: URLSearchParams,
  cacheKey: string,
  reportVersion: number,
  reportTimeZone: string
) {
  const response = await buildStudioReportResponse({
    ...buildStudioReportRequestArgs(studioId, searchParams, { timeZone: reportTimeZone }),
    reportVersion,
  })
  const payload = await response.json()
  // Saved before the request lets go (it logs and carries on if the save fails). A fallback
  // report is shown this once but never saved as if it were the real figures.
  if (!isPartialReportPayload(payload)) {
    await writeStudioReportSnapshot({ cacheKey, studioId, payload, version: reportVersion })
  }
  return payload
}

/**
 * Rebuild a stale report after answering with the old copy. `after()` keeps the function
 * running until the rebuild has finished, so it is never paused holding database connections.
 */
function refreshReportSnapshotAfterResponse(
  studioId: string,
  searchParams: URLSearchParams,
  cacheKey: string,
  reportVersion: number,
  reportTimeZone: string
) {
  const params = new URLSearchParams(searchParams.toString())
  after(
    reportRefreshQueue.schedule(cacheKey, () =>
      buildAndCacheReportPayload(studioId, params, cacheKey, reportVersion, reportTimeZone)
    )
  )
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

  const reportTimeZone = await resolveStudioReportTimeZone(studioId, request.nextUrl.searchParams)
  const cacheSearchParams = addReportTimeZoneToSearchParams(request.nextUrl.searchParams, reportTimeZone)
  const reportVersion = await readStudioReportVersion(studioId)
  const cacheKey = reportCacheKey(studioId, cacheSearchParams, reportVersion)
  const snapshotCacheKey = studioReportSnapshotCacheKey(studioId, cacheSearchParams)
  const forceRefresh = request.headers.has("x-force-refresh")
  const cached = reportResponseCache.get(cacheKey)
  if (!forceRefresh && cached?.payload && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.payload, { headers: { "x-report-cache": "HIT" } })
  }
  if (!forceRefresh && cached?.promise) {
    const payload = await cached.promise
    return NextResponse.json(payload, { headers: { "x-report-cache": "HIT" } })
  }

  if (!forceRefresh) {
    const snapshot = await readStudioReportSnapshot(snapshotCacheKey)
    const snapshotMatchesLiveVersion = snapshot?.version === reportVersion
    if (snapshot && snapshotMatchesLiveVersion && isReportSnapshotFresh(snapshot)) {
      reportResponseCache.set(cacheKey, { expiresAt: Date.now() + REPORT_CACHE_TTL_MS, payload: snapshot.payload })
      return NextResponse.json(snapshot.payload, {
        headers: {
          "x-report-cache": "SNAPSHOT_HIT",
          "x-report-snapshot-generated-at": snapshot.generatedAt.toISOString(),
        },
      })
    }
    if (snapshot && snapshotMatchesLiveVersion && isReportSnapshotUsable(snapshot)) {
      refreshReportSnapshotAfterResponse(
        studioId,
        request.nextUrl.searchParams,
        snapshotCacheKey,
        reportVersion,
        reportTimeZone
      )
      return NextResponse.json(snapshot.payload, {
        headers: {
          "x-report-cache": "SNAPSHOT_STALE",
          "x-report-snapshot-generated-at": snapshot.generatedAt.toISOString(),
        },
      })
    }
  }

  const promise = buildAndCacheReportPayload(
    studioId,
    request.nextUrl.searchParams,
    snapshotCacheKey,
    reportVersion,
    reportTimeZone
  )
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

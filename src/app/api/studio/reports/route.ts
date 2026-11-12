import { after, NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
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
import { createStudioReportRefreshCoordinator } from "@/lib/reporting/studio-report-refresh-coordinator"
import { isPartialReportPayload } from "@/lib/reporting/studio-report-partial-payload"

// A stale visit answers at once and then rebuilds its reports one after
// another while `after()` holds the function open, so the limit has to cover a
// page's worth of rebuilds. Stated here so it does not depend on the project
// default.
export const maxDuration = 60

const REPORT_CACHE_TTL_MS = 120_000
const MAX_REPORT_RESPONSE_CACHE_ENTRIES = 100
const reportResponseCache = new Map<string, { expiresAt: number; payload?: unknown; promise?: Promise<unknown> }>()
// `after()` keeps this function running until a snapshot rebuild has finished.
// See studio-report-refresh-coordinator.ts for why a rebuild is never left
// running on its own.
const reportSnapshotRefreshes = createStudioReportRefreshCoordinator((work) => after(work), {
  isUnusableResult: isPartialReportPayload,
})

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
  await writeStudioReportSnapshot({ cacheKey, studioId, payload, version: reportVersion })
  return payload
}

function refreshStaleReportSnapshot(
  studioId: string,
  searchParams: URLSearchParams,
  cacheKey: string,
  reportVersion: number,
  reportTimeZone: string
) {
  const params = new URLSearchParams(searchParams.toString())
  return reportSnapshotRefreshes.refresh(cacheKey, () =>
    buildAndCacheReportPayload(studioId, params, cacheKey, reportVersion, reportTimeZone)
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
      await refreshStaleReportSnapshot(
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

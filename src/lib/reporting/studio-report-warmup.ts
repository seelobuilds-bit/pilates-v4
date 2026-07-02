import { db } from "@/lib/db"
import { buildStudioReportRequestArgs } from "./studio-report-request-args"
import { buildStudioReportResponse } from "./studio-report-response"
import {
  readStudioReportVersion,
  studioReportSnapshotCacheKey,
  writeStudioReportSnapshot,
} from "./studio-report-snapshots"
import { addReportTimeZoneToSearchParams, resolveStudioReportTimeZone } from "./studio-report-timezone"

const DEFAULT_WARM_PERIODS = ["30"] as const
const DEFAULT_MAX_LOCATIONS_PER_STUDIO = 5

export async function warmStudioReportSnapshot(studioId: string, searchParams = new URLSearchParams({ days: "30" })) {
  const reportTimeZone = await resolveStudioReportTimeZone(studioId, searchParams)
  const cacheSearchParams = addReportTimeZoneToSearchParams(searchParams, reportTimeZone)
  const cacheKey = studioReportSnapshotCacheKey(studioId, cacheSearchParams)
  const version = await readStudioReportVersion(studioId)
  const response = await buildStudioReportResponse({
    ...buildStudioReportRequestArgs(studioId, searchParams, { timeZone: reportTimeZone }),
    reportVersion: version,
  })
  const payload = await response.json()
  await writeStudioReportSnapshot({ cacheKey, studioId, payload, version })
  return { cacheKey }
}

function reportWarmupSearchParams(args: { days: string; locationId?: string }) {
  const params = new URLSearchParams({ days: args.days })
  if (args.locationId) params.set("locationId", args.locationId)
  return params
}

export async function warmStudioReportSnapshotSet(args: {
  studioId: string
  periods?: readonly string[]
  maxLocations?: number
}) {
  const periods = args.periods && args.periods.length > 0 ? args.periods : DEFAULT_WARM_PERIODS
  const maxLocations = Math.min(Math.max(args.maxLocations ?? DEFAULT_MAX_LOCATIONS_PER_STUDIO, 0), 25)
  const locations = maxLocations > 0
    ? await db.location.findMany({
        where: { studioId: args.studioId, isActive: true },
        select: { id: true },
        orderBy: { name: "asc" },
        take: maxLocations,
      })
    : []
  const locationIds = [undefined, ...locations.map((location) => location.id)]
  const results = []

  for (const days of periods) {
    for (const locationId of locationIds) {
      const warmed = await warmStudioReportSnapshot(
        args.studioId,
        reportWarmupSearchParams({ days, locationId })
      )
      results.push({ days, locationId: locationId || "all", ...warmed })
    }
  }

  return results
}

export async function warmDefaultStudioReportSnapshots(args: {
  limit?: number
  maxLocations?: number
  periods?: readonly string[]
} = {}) {
  const limit = Math.min(Math.max(args.limit ?? 3, 1), 100)
  const studios = await db.studio.findMany({
    select: { id: true },
    orderBy: { updatedAt: "desc" },
    take: limit,
  })

  const results = []
  for (const studio of studios) {
    try {
      const warmed = await warmStudioReportSnapshotSet({
        studioId: studio.id,
        maxLocations: args.maxLocations,
        periods: args.periods,
      })
      results.push({ studioId: studio.id, ok: true, snapshots: warmed.length, warmed })
    } catch (error) {
      console.error("Failed to warm studio report snapshot:", { studioId: studio.id, error })
      results.push({ studioId: studio.id, ok: false })
    }
  }

  return {
    warmed: results.reduce((sum, result) => sum + (result.ok ? result.snapshots || 0 : 0), 0),
    failed: results.filter((result) => !result.ok).length,
    total: results.length,
    results,
  }
}

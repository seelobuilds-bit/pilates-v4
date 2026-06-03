import { db } from "@/lib/db"
import { buildStudioReportRequestArgs } from "./studio-report-request-args"
import { buildStudioReportResponse } from "./studio-report-response"
import {
  studioReportSnapshotCacheKey,
  writeStudioReportSnapshot,
} from "./studio-report-snapshots"

export async function warmStudioReportSnapshot(studioId: string, searchParams = new URLSearchParams({ days: "30" })) {
  const cacheKey = studioReportSnapshotCacheKey(studioId, searchParams)
  const response = await buildStudioReportResponse(buildStudioReportRequestArgs(studioId, searchParams))
  const payload = await response.json()
  await writeStudioReportSnapshot({ cacheKey, studioId, payload })
  return { cacheKey }
}

export async function warmDefaultStudioReportSnapshots(args: { limit?: number } = {}) {
  const limit = Math.min(Math.max(args.limit ?? 25, 1), 100)
  const studios = await db.studio.findMany({
    select: { id: true },
    orderBy: { updatedAt: "desc" },
    take: limit,
  })

  const results = []
  for (const studio of studios) {
    try {
      const warmed = await warmStudioReportSnapshot(studio.id)
      results.push({ studioId: studio.id, ok: true, ...warmed })
    } catch (error) {
      console.error("Failed to warm studio report snapshot:", { studioId: studio.id, error })
      results.push({ studioId: studio.id, ok: false })
    }
  }

  return {
    warmed: results.filter((result) => result.ok).length,
    failed: results.filter((result) => !result.ok).length,
    total: results.length,
    results,
  }
}

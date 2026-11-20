import { db } from "@/lib/db"
import { isPartialReportPayload } from "@/lib/reporting/studio-report-partial-payload"

const REPORT_SNAPSHOT_FRESH_MS = 15 * 60_000
const REPORT_SNAPSHOT_STALE_MS = 24 * 60 * 60_000
const IGNORED_REPORT_CACHE_PARAMS = new Set(["attempt", "rid"])
// Raise when the saved report changes shape, so a snapshot saved by older code
// (up to a day old) is never shown by a page that expects the new fields.
// 2: revenue by source grouped by what was sold, fill rate by day compared over time.
const REPORT_SNAPSHOT_FORMAT = "2"

export type StudioReportSnapshot = {
  payload: unknown
  version: number
  generatedAt: Date
  expiresAt: Date
}

export function studioReportSnapshotCacheKey(studioId: string, searchParams: URLSearchParams) {
  const params = new URLSearchParams(searchParams.toString())
  for (const param of IGNORED_REPORT_CACHE_PARAMS) {
    params.delete(param)
  }
  params.sort()
  return `${studioId}:f${REPORT_SNAPSHOT_FORMAT}:${params.toString()}`
}

export function studioReportSnapshotExpiry(now = new Date()) {
  return new Date(now.getTime() + REPORT_SNAPSHOT_FRESH_MS)
}

export function isReportSnapshotFresh(snapshot: StudioReportSnapshot, now = new Date()) {
  return snapshot.expiresAt.getTime() > now.getTime()
}

export function isReportSnapshotUsable(snapshot: StudioReportSnapshot, now = new Date()) {
  return snapshot.generatedAt.getTime() + REPORT_SNAPSHOT_STALE_MS > now.getTime()
}

export async function readStudioReportSnapshot(cacheKey: string) {
  try {
    const rows = await db.$queryRaw<StudioReportSnapshot[]>`
      SELECT
        "payload",
        "version",
        "generatedAt",
        "expiresAt"
      FROM "StudioReportSnapshot"
      WHERE "cacheKey" = ${cacheKey}
      LIMIT 1
    `
    return rows[0] ?? null
  } catch (error) {
    console.warn("Studio report snapshot read skipped:", error)
    return null
  }
}

export async function readStudioReportVersion(studioId: string) {
  try {
    const rows = await db.$queryRaw<Array<{ version: number }>>`
      SELECT "version"
      FROM "StudioReportFreshness"
      WHERE "studioId" = ${studioId}
      LIMIT 1
    `
    return rows[0]?.version ?? 0
  } catch (error) {
    console.warn("Studio report freshness read skipped:", error)
    return 0
  }
}

export async function writeStudioReportSnapshot(args: {
  cacheKey: string
  studioId: string
  payload: unknown
  version?: number
  expiresAt?: Date
}) {
  const { cacheKey, studioId, payload, version = 0, expiresAt = studioReportSnapshotExpiry() } = args
  // Saving a fallback would serve incomplete figures as "fresh" for 15 minutes.
  if (isPartialReportPayload(payload)) return
  try {
    await db.$executeRaw`
      INSERT INTO "StudioReportSnapshot" (
        "cacheKey",
        "studioId",
        "payload",
        "version",
        "generatedAt",
        "expiresAt",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        ${cacheKey},
        ${studioId},
        ${JSON.stringify(payload)}::jsonb,
        ${version},
        NOW(),
        ${expiresAt},
        NOW(),
        NOW()
      )
      ON CONFLICT ("cacheKey") DO UPDATE SET
        "payload" = EXCLUDED."payload",
        "version" = EXCLUDED."version",
        "generatedAt" = EXCLUDED."generatedAt",
        "expiresAt" = EXCLUDED."expiresAt",
        "updatedAt" = EXCLUDED."updatedAt"
    `
  } catch (error) {
    console.warn("Studio report snapshot write skipped:", error)
  }
}

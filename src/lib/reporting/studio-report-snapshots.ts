import { db } from "@/lib/db"

const REPORT_SNAPSHOT_FRESH_MS = 15 * 60_000
const REPORT_SNAPSHOT_STALE_MS = 24 * 60 * 60_000
const IGNORED_REPORT_CACHE_PARAMS = new Set(["attempt", "rid"])

export type StudioReportSnapshot = {
  payload: unknown
  generatedAt: Date
  expiresAt: Date
}

export function studioReportSnapshotCacheKey(studioId: string, searchParams: URLSearchParams) {
  const params = new URLSearchParams(searchParams.toString())
  for (const param of IGNORED_REPORT_CACHE_PARAMS) {
    params.delete(param)
  }
  params.sort()
  return `${studioId}:${params.toString()}`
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

export async function writeStudioReportSnapshot(args: {
  cacheKey: string
  studioId: string
  payload: unknown
  expiresAt?: Date
}) {
  const { cacheKey, studioId, payload, expiresAt = studioReportSnapshotExpiry() } = args
  try {
    await db.$executeRaw`
      INSERT INTO "StudioReportSnapshot" (
        "cacheKey",
        "studioId",
        "payload",
        "generatedAt",
        "expiresAt",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        ${cacheKey},
        ${studioId},
        ${JSON.stringify(payload)}::jsonb,
        NOW(),
        ${expiresAt},
        NOW(),
        NOW()
      )
      ON CONFLICT ("cacheKey") DO UPDATE SET
        "payload" = EXCLUDED."payload",
        "generatedAt" = EXCLUDED."generatedAt",
        "expiresAt" = EXCLUDED."expiresAt",
        "updatedAt" = EXCLUDED."updatedAt"
    `
  } catch (error) {
    console.warn("Studio report snapshot write skipped:", error)
  }
}

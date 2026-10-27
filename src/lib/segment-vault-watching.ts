import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { VAULT_WATCHED_TO_END_PERCENT } from "@/lib/vault/folder-logic"

// Customer group rules built from Vault video watching (26 Oct 2026): for example "watched three
// videos to the end" for a class or subscription offer, or "started a video but never finished one".

export const VAULT_VIDEOS_STARTED_FIELD = "vault_videos_started"
export const VAULT_VIDEOS_FINISHED_FIELD = "vault_videos_finished"
export const VAULT_WATCH_FIELDS: ReadonlySet<string> = new Set([VAULT_VIDEOS_STARTED_FIELD, VAULT_VIDEOS_FINISHED_FIELD])

export type VaultWatchCounts = { started: number; finished: number }
export const NO_VAULT_WATCHING: VaultWatchCounts = { started: 0, finished: 0 }

type VaultWatchCountRow = { clientId: string; started: bigint | number; finished: bigint | number }

/**
 * How many of the studio's videos each customer has started and watched to the end, as one query.
 * Progress saved before the watch share existed counts from its seconds and the video's length.
 */
export async function loadVaultWatchCounts(studioId: string, clientIds?: string[]) {
  const clientFilter =
    clientIds && clientIds.length > 0 ? Prisma.sql`AND e."clientId" IN (${Prisma.join(clientIds)})` : Prisma.empty
  const rows = await db.$queryRaw<VaultWatchCountRow[]>`
    SELECT e."clientId" AS "clientId",
           COUNT(*) FILTER (WHERE p."watchedPercent" > 0 OR p."watchedSeconds" > 0) AS "started",
           COUNT(*) FILTER (
             WHERE p."watchedPercent" >= ${VAULT_WATCHED_TO_END_PERCENT}
                OR (p."watchedPercent" = 0 AND l."videoDuration" > 0
                    AND p."watchedSeconds" * 100 >= ${VAULT_WATCHED_TO_END_PERCENT} * l."videoDuration")
           ) AS "finished"
    FROM "VaultProgress" p
    JOIN "VaultEnrollment" e ON e."id" = p."enrollmentId"
    JOIN "VaultCourse" c ON c."id" = e."courseId"
    JOIN "VaultLesson" l ON l."id" = p."lessonId"
    WHERE c."studioId" = ${studioId}
      AND e."clientId" IS NOT NULL
      ${clientFilter}
    GROUP BY e."clientId"
  `
  const counts = new Map<string, VaultWatchCounts>()
  for (const row of rows) counts.set(row.clientId, { started: Number(row.started), finished: Number(row.finished) })
  return counts
}

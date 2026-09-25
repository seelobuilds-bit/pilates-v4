import { Prisma } from "@prisma/client"
import { cache } from "react"
import { db } from "@/lib/db"
import type { BooleanStudioFeatureKey, StudioFeatureKey, StudioFeatureValueFor } from "./registry"
import type { StudioFeatureValue, StudioFeatureValues } from "./types"
import { StudioFeatureInputError, resolveStudioFeatureValues } from "./values"

export class StudioFeatureSchemaPendingError extends StudioFeatureInputError {
  constructor() {
    super("The database update for Features & rules has not been applied yet, so changes cannot be saved.", 409)
  }
}

let warnedMissingTable = false

function isMissingFeatureTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && error.meta?.code === "42P01"
}

async function readStoredSettings(studioId: string) {
  try {
    const rows = await db.studioFeatureSetting.findMany({
      where: { studioId },
      select: { key: true, value: true, updatedAt: true, updatedById: true },
    })
    return { rows, schemaReady: true }
  } catch (error) {
    if (!isMissingFeatureTable(error)) throw error
    // Until prisma/sql/add_studio_feature_settings.sql is applied, every switch reads its default.
    if (!warnedMissingTable) {
      warnedMissingTable = true
      console.warn("Studio feature settings table is missing; using defaults. Apply prisma/sql/add_studio_feature_settings.sql.")
    }
    return { rows: [], schemaReady: false }
  }
}

/** Every switch for one studio, with defaults filled in. Read once per request. */
export const getStudioFeatures = cache(async function getStudioFeatures(studioId: string): Promise<StudioFeatureValues> {
  const { rows } = await readStoredSettings(studioId)
  return resolveStudioFeatureValues(rows)
})

export async function getStudioFeatureValue<K extends StudioFeatureKey>(studioId: string, key: K): Promise<StudioFeatureValueFor<K>> {
  const values = await getStudioFeatures(studioId)
  return values[key] as StudioFeatureValueFor<K>
}

export async function isStudioFeatureOn(studioId: string, key: BooleanStudioFeatureKey): Promise<boolean> {
  return (await getStudioFeatures(studioId))[key] === true
}

/** Values plus who last changed each stored switch, for the Features & rules tab. */
export async function loadStudioFeatureSettings(studioId: string) {
  const { rows, schemaReady } = await readStoredSettings(studioId)
  const editorIds = [...new Set(rows.map((row) => row.updatedById).filter((id): id is string => Boolean(id)))]
  const editors = editorIds.length
    ? await db.user.findMany({ where: { id: { in: editorIds } }, select: { id: true, firstName: true, lastName: true } })
    : []
  const names = new Map(editors.map((user) => [user.id, [user.firstName, user.lastName].filter(Boolean).join(" ") || "CURRENT"]))
  const changes: Record<string, { updatedAt: string; updatedBy: string | null }> = {}
  for (const row of rows) {
    changes[row.key] = { updatedAt: row.updatedAt.toISOString(), updatedBy: row.updatedById ? names.get(row.updatedById) ?? "CURRENT" : null }
  }
  return { values: resolveStudioFeatureValues(rows), changes, schemaReady }
}

export async function saveStudioFeatureSettings(
  studioId: string,
  changes: readonly { key: string; value: StudioFeatureValue }[],
  actorUserId: string
) {
  try {
    await db.$transaction(
      changes.map((change) =>
        db.studioFeatureSetting.upsert({
          where: { studioId_key: { studioId, key: change.key } },
          create: { studioId, key: change.key, value: change.value, updatedById: actorUserId },
          update: { value: change.value, updatedById: actorUserId },
        })
      )
    )
  } catch (error) {
    if (isMissingFeatureTable(error)) throw new StudioFeatureSchemaPendingError()
    throw error
  }
}

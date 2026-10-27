import { Prisma, SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"
import { getSocialMediaMode } from "@/lib/social-media-mode"
import {
  STORY_CALLS_TO_ACTION,
  STORY_DEFAULT_SETTINGS,
  STORY_DESIGNS,
  STORY_LIMITS,
  StoryInputError,
  type StoryRule,
  type StorySettings,
} from "./logic"

export class StorySchemaPendingError extends StoryInputError {
  constructor() {
    super("The database update for auto stories has not been applied yet, so changes cannot be saved.", 409)
  }
}

/** True until prisma/sql/add_instagram_auto_stories.sql has been applied. */
export function isMissingStorySchema(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021" || error.code === "P2022") return true
  return error.code === "P2010" && (error.meta?.code === "42P01" || error.meta?.code === "42703")
}

export type StoredStoryRule = StoryRule & { id: string }

function toSettings(row: {
  isActive: boolean
  maxPerDay: number
  quietStart: string
  quietEnd: string
  callToAction: string
  design: string
  headline: string
  classesPerStory?: number | null
} | null): StorySettings {
  if (!row) return { ...STORY_DEFAULT_SETTINGS }
  return {
    isActive: row.isActive,
    maxPerDay: row.maxPerDay,
    quietStart: row.quietStart,
    quietEnd: row.quietEnd,
    callToAction: STORY_CALLS_TO_ACTION.find((value) => value === row.callToAction) || STORY_DEFAULT_SETTINGS.callToAction,
    design: STORY_DESIGNS.find((value) => value === row.design) || STORY_DEFAULT_SETTINGS.design,
    headline: row.headline || STORY_DEFAULT_SETTINGS.headline,
    classesPerStory:
      typeof row.classesPerStory === "number" && row.classesPerStory >= STORY_LIMITS.classesPerStory.min && row.classesPerStory <= STORY_LIMITS.classesPerStory.max
        ? row.classesPerStory
        : STORY_DEFAULT_SETTINGS.classesPerStory,
  }
}

export async function loadStorySetup(studioId: string) {
  const [settingsRow, ruleRows] = await Promise.all([
    db.instagramStorySettings.findUnique({ where: { studioId } }),
    db.instagramStoryRule.findMany({ where: { studioId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
  ])
  const rules: StoredStoryRule[] = ruleRows.map((row) => ({
    id: row.id,
    name: row.name,
    isActive: row.isActive,
    fillBelowPercent: row.fillBelowPercent,
    hoursBefore: row.hoursBefore,
    classTypeIds: row.classTypeIds,
    locationIds: row.locationIds,
  }))
  return { settings: toSettings(settingsRow), rules, repliesReadyAt: settingsRow?.repliesReadyAt ?? null, saved: Boolean(settingsRow) }
}

/** Saves the whole Auto stories card at once. Class types and locations must be the studio's own. */
export async function saveStorySetup(params: { studioId: string; userId: string; settings: StorySettings; rules: StoryRule[] }) {
  const typeIds = [...new Set(params.rules.flatMap((rule) => rule.classTypeIds))]
  const locationIds = [...new Set(params.rules.flatMap((rule) => rule.locationIds))]
  const [types, locations] = await Promise.all([
    typeIds.length ? db.classType.findMany({ where: { studioId: params.studioId, id: { in: typeIds } }, select: { id: true } }) : [],
    locationIds.length ? db.location.findMany({ where: { studioId: params.studioId, id: { in: locationIds } }, select: { id: true } }) : [],
  ])
  if (types.length !== typeIds.length) throw new StoryInputError("One of the chosen class types is not part of this studio.")
  if (locations.length !== locationIds.length) throw new StoryInputError("One of the chosen locations is not part of this studio.")

  try {
    await db.$transaction(async (tx) => {
      await tx.instagramStorySettings.upsert({
        where: { studioId: params.studioId },
        create: { studioId: params.studioId, ...params.settings, updatedById: params.userId },
        update: { ...params.settings, updatedById: params.userId },
      })
      const keepIds = params.rules.map((rule) => rule.id).filter((id): id is string => Boolean(id))
      await tx.instagramStoryRule.deleteMany({ where: { studioId: params.studioId, ...(keepIds.length ? { id: { notIn: keepIds } } : {}) } })
      for (const [position, rule] of params.rules.entries()) {
        const data = {
          name: rule.name,
          isActive: rule.isActive,
          fillBelowPercent: rule.fillBelowPercent,
          hoursBefore: rule.hoursBefore,
          classTypeIds: rule.classTypeIds,
          locationIds: rule.locationIds,
          position,
        }
        const updated = rule.id
          ? await tx.instagramStoryRule.updateMany({ where: { id: rule.id, studioId: params.studioId }, data })
          : { count: 0 }
        if (updated.count === 0) await tx.instagramStoryRule.create({ data: { studioId: params.studioId, ...data } })
      }
    })
  } catch (error) {
    if (isMissingStorySchema(error)) throw new StorySchemaPendingError()
    throw error
  }
}

export async function markStoryRepliesReady(studioId: string, at: Date | null) {
  // An owner can post a story from the tab before ever saving the settings, so the row may not exist yet.
  await db.instagramStorySettings.upsert({ where: { studioId }, create: { studioId, repliesReadyAt: at }, update: { repliesReadyAt: at } })
}

export type StoryInstagramAccount = {
  id: string
  platformUserId: string
  username: string
  accessToken: string
  tokenExpiresAt: Date | null
}

export type StoryAccountState = "ready" | "not_connected" | "expired" | "test_mode"

/**
 * The studio's own connected Instagram account (not a teacher's), and whether it can post.
 * Accounts made in the simulated social mode carry a stand-in login and can never post.
 */
export async function loadStudioInstagramAccount(studioId: string): Promise<{ state: StoryAccountState; username: string | null; account: StoryInstagramAccount | null }> {
  const account = await db.socialMediaAccount.findFirst({
    where: { studioId, teacherId: null, platform: SocialPlatform.INSTAGRAM, isActive: true },
    orderBy: { updatedAt: "desc" },
    select: { id: true, platformUserId: true, username: true, accessToken: true, tokenExpiresAt: true },
  })
  if (!account) return { state: "not_connected", username: null, account: null }
  if (getSocialMediaMode() !== "LIVE" || !account.accessToken || account.accessToken === "mock_token") {
    return { state: "test_mode", username: account.username, account: null }
  }
  if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= Date.now()) {
    return { state: "expired", username: account.username, account: null }
  }
  return { state: "ready", username: account.username, account }
}

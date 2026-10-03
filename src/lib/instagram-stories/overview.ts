import { db } from "@/lib/db"
import { PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
import { getStudioFeatures } from "@/lib/studio-features/store"
import { getAppBaseUrl } from "@/lib/studio-links"
import type { StoryDesign } from "./design"
import { resolveStoryTransportMode } from "./graph"
import { buildStoryImageUrl, buildStoryShortLinkUrl } from "./links"
import { STORY_LIMITS, fillPercent, type StoryPlanDecision } from "./logic"
import { AUTO_STORIES_SWITCH, loadStoryStudio, planStudioStories } from "./runner"
import { isMissingStorySchema, loadStorySetup, loadStudioInstagramAccount } from "./store"

// Everything the Auto stories tab shows: the owner's settings and rules, whether CURRENT has the
// feature on and Instagram is connected, what the sweep would do next, and what it has posted.

export async function loadStoryOverview(studioId: string, now = new Date()) {
  const features = await getStudioFeatures(studioId)
  const switchOn = features[AUTO_STORIES_SWITCH] === true
  const [account, studio, classTypes, locations] = await Promise.all([
    loadStudioInstagramAccount(studioId),
    loadStoryStudio(studioId),
    db.classType.findMany({ where: { studioId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.location.findMany({ where: { studioId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ])
  const hidden = new Set(studio?.hiddenClassTypeIds ?? [])
  const base = {
    switchOn,
    mode: resolveStoryTransportMode(),
    account: { state: account.state, username: account.username },
    timeZone: studio?.timeZone ?? "UTC",
    // Rules can only pick class types that appear on the booking page.
    classTypes: classTypes.filter((classType) => !hidden.has(classType.id)),
    locations,
    limits: STORY_LIMITS,
  }

  let setup: Awaited<ReturnType<typeof loadStorySetup>>
  try {
    setup = await loadStorySetup(studioId)
  } catch (error) {
    if (!isMissingStorySchema(error)) throw error
    return { ...base, schemaReady: false as const }
  }

  const activeRules = setup.rules.filter((rule) => rule.isActive)
  const planned = studio && activeRules.length > 0
    ? await planStudioStories({ studio, settings: setup.settings, rules: activeRules, now, horizonHours: STORY_LIMITS.hoursBefore.max })
    : null
  const upcoming = planned
    ? planned.plan.slice(0, 12).map((item) => {
        const row = planned.classes.get(item.classId)!
        return {
          classSessionId: item.classId,
          name: row.name,
          startTime: row.startTime.toISOString(),
          timeZone: row.timeZone,
          teacherFirstName: row.teacherFirstName,
          booked: row.booked,
          capacity: row.capacity,
          fill: fillPercent(row.booked, row.capacity),
          decision: item.decision as StoryPlanDecision,
          ruleName: item.rule.name,
          checkFrom: item.checkFrom?.toISOString() ?? null,
        }
      })
    : []

  const posts = await db.instagramStoryPost.findMany({ where: { studioId }, orderBy: { createdAt: "desc" }, take: 30 })
  const bookedNow = posts.length
    ? await db.booking.groupBy({
        by: ["classSessionId"],
        where: { classSessionId: { in: posts.map((post) => post.classSessionId) }, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
        _count: { _all: true },
      })
    : []
  const bookedByClass = new Map(bookedNow.map((row) => [row.classSessionId, row._count._all]))
  const appBaseUrl = getAppBaseUrl()

  return {
    ...base,
    schemaReady: true as const,
    settings: setup.settings,
    rules: setup.rules,
    repliesReady: Boolean(setup.repliesReadyAt),
    postsToday: planned?.postsToday ?? null,
    upcoming,
    posts: posts.map((post) => {
      const design = post.design as unknown as StoryDesign
      return {
        id: post.id,
        status: post.status,
        className: design?.className ?? "Class",
        dateLabel: design?.dateLabel ?? "",
        timeLabel: design?.timeLabel ?? "",
        callToAction: design?.callToAction ?? null,
        reason: post.reason,
        ruleName: post.ruleName,
        createdAt: post.createdAt.toISOString(),
        postedAt: post.postedAt?.toISOString() ?? null,
        classStartTime: post.classStartTime.toISOString(),
        bookedAtPost: post.bookedAtPost,
        capacityAtPost: post.capacityAtPost,
        bookedNow: bookedByClass.get(post.classSessionId) ?? null,
        linkOpens: post.linkOpens,
        replyCount: post.replyCount,
        errorMessage: post.errorMessage,
        imageUrl: buildStoryImageUrl("", post.id),
        shortLink: buildStoryShortLinkUrl(appBaseUrl, post.shortCode),
      }
    }),
  }
}

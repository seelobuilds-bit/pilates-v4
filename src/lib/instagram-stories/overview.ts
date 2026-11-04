import { db } from "@/lib/db"
import { PLACE_HOLDING_BOOKING_STATUSES } from "@/lib/class-capacity"
import { getStudioFeatures } from "@/lib/studio-features/store"
import { getAppBaseUrl } from "@/lib/studio-links"
import { storyDesignBackground } from "./backgrounds"
import { storyDesignClasses, type StoryDesign } from "./design"
import { resolveStoryTransportMode } from "./graph"
import { buildStoryImageUrl, buildStoryShortLinkUrl } from "./links"
import { STORY_LIMITS, fillPercent, storyPostClassIds, type StoryPlanDecision } from "./logic"
import { AUTO_STORIES_SWITCH, loadClassesAlreadyInStories, loadStoryClasses, loadStoryStudio, planStudioStories } from "./runner"
import { isMissingStorySchema, loadStorySetup, loadStudioInstagramAccount } from "./store"

// Everything the Auto stories tab shows: the owner's settings and rules, whether CURRENT has the
// feature on and Instagram is connected, what the sweep would do next, the classes the owner can
// pick for a story, and what has been posted.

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
          storySize: item.storySize ?? null,
          ruleName: item.rule.name,
          checkFrom: item.checkFrom?.toISOString() ?? null,
        }
      })
    : []

  // "Pick classes for a story": every class with a place left in the next seven days.
  const pickableRows = studio ? (await loadStoryClasses(studio, now, STORY_LIMITS.pickHorizonHours)).filter((row) => row.booked < row.capacity).slice(0, 120) : []
  const lastStoryAt = await loadClassesAlreadyInStories(studioId, pickableRows.map((row) => row.id))
  const pickable = pickableRows.map((row) => ({
    classSessionId: row.id,
    name: row.name,
    startTime: row.startTime.toISOString(),
    timeZone: row.timeZone,
    teacherFirstName: row.teacherFirstName,
    locationName: studio && studio.activeLocationCount > 1 ? row.locationName : null,
    booked: row.booked,
    capacity: row.capacity,
    fill: fillPercent(row.booked, row.capacity),
    lastStoryAt: lastStoryAt.get(row.id)?.toISOString() ?? null,
  }))

  const posts = await db.instagramStoryPost.findMany({ where: { studioId }, orderBy: { createdAt: "desc" }, take: 30 })
  const postClassIds = [...new Set(posts.flatMap((post) => storyPostClassIds(post)))]
  const bookedNow = postClassIds.length
    ? await db.booking.groupBy({
        by: ["classSessionId"],
        where: { classSessionId: { in: postClassIds }, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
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
    pickable,
    posts: posts.map((post) => {
      const design = post.design as unknown as StoryDesign
      const classIds = storyPostClassIds(post)
      const classes = storyDesignClasses(design, { classSessionId: post.classSessionId, startTime: post.classStartTime })
      const counted = classIds.filter((id) => bookedByClass.has(id))
      return {
        id: post.id,
        status: post.status,
        source: post.source === "OWNER" ? ("OWNER" as const) : ("RULE" as const),
        className: design?.className ?? "Class",
        dateLabel: design?.dateLabel ?? "",
        timeLabel: design?.timeLabel ?? "",
        classes: classes.map((item) => ({ className: item.className, dateLabel: item.dateLabel, shortDateLabel: item.shortDateLabel, timeLabel: item.timeLabel })),
        callToAction: design?.callToAction ?? null,
        backgroundKind: storyDesignBackground(design).kind,
        reason: post.reason,
        ruleName: post.ruleName,
        createdAt: post.createdAt.toISOString(),
        postedAt: post.postedAt?.toISOString() ?? null,
        classStartTime: post.classStartTime.toISOString(),
        bookedAtPost: post.bookedAtPost,
        capacityAtPost: post.capacityAtPost,
        // Booked now across the story's classes (null when none of them is still on the timetable).
        bookedNow: counted.length ? classIds.reduce((sum, id) => sum + (bookedByClass.get(id) ?? 0), 0) : null,
        linkOpens: post.linkOpens,
        replyCount: post.replyCount,
        errorMessage: post.errorMessage,
        imageUrl: buildStoryImageUrl("", post.id),
        shortLink: buildStoryShortLinkUrl(appBaseUrl, post.shortCode),
      }
    }),
  }
}

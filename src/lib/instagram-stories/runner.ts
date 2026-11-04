import { Prisma, SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { NOT_CANCELLED_BY_STUDIO, PLACE_HOLDING_BOOKING_STATUSES, isCancelledByStudio } from "@/lib/class-capacity"
import { loadHiddenEventClassTypeIds } from "@/lib/class-event-visibility"
import { getAppBaseUrl } from "@/lib/studio-links"
import { resolveClassSessionTimeZone, resolveStudioTimeZone } from "@/lib/timezone"
import { resolveStoryBackground } from "./background-store"
import type { StoryBackground, StoryBackgroundChoice } from "./backgrounds"
import { buildStoryDesign } from "./design"
import {
  createStoryContainer,
  getContainerStatus,
  publishStoryContainer,
  refreshInstagramToken,
  resolveStoryTransportMode,
  subscribeAccountToMessages,
  type StoryTransportMode,
} from "./graph"
import { buildStoryImageUrl } from "./links"
import {
  MIN_MINUTES_BEFORE_START,
  STORY_LIMITS,
  STORY_POST_COUNTED_STATUSES,
  StoryInputError,
  describeGroupStoryReason,
  describeOwnerStoryReason,
  describeStoryReason,
  generateStoryShortCode,
  isInQuietHours,
  planStoryRun,
  storyDateLabel,
  storyPostClassIds,
  storyTimeLabel,
  studioDayStartUtc,
  usesUsDateStyle,
  type StoryClassCandidate,
  type StoryPlanItem,
  type StorySettings,
} from "./logic"
import {
  isMissingStorySchema,
  loadStorySetup,
  loadStudioInstagramAccount,
  markStoryRepliesReady,
  type StoredStoryRule,
  type StoryAccountState,
  type StoryInstagramAccount,
} from "./store"

// The every-ten-minutes sweep behind auto stories (/api/cron/instagram-stories). For each studio
// with CURRENT's "Auto stories" switch on, it finishes any story already under way (including one
// the owner posted from the tab), then, if the owner's own switch is on, posts at most one new
// story. The rules post a class once at most (one story can hold several classes when the owner
// groups them), never when it is cancelled, full or less than an hour away, never in quiet hours
// and never past the studio's stories-a-day limit. Times are the studio's own.

export const AUTO_STORIES_SWITCH = "instagram.autoStories"
const MAX_ATTEMPTS = 3
const LEASE_MS = 3 * 60 * 1000
const RETRY_MS = 10 * 60 * 1000
/** A story still not up this long after it was picked is given up on (Instagram's containers last a day). */
const GIVE_UP_AFTER_MS = 2 * 60 * 60 * 1000

export type StoryStudioInfo = {
  id: string
  name: string
  subdomain: string
  country: string
  timeZone: string
  primaryColor: string | null
  logoUrl: string | null
  brandingConfig: { primaryColor: string | null; canvasColor: string | null; textPrimary: string | null; logoUrl: string | null } | null
  typographyConfig: {
    displayFontKey: string | null
    bodyFontKey: string | null
    displayFontFamily: string | null
    bodyFontFamily: string | null
    displayFontSourceUrl: string | null
    bodyFontSourceUrl: string | null
  } | null
  activeLocationCount: number
  /** What the studio keeps off its booking page: never promoted, never printed. */
  hiddenClassTypeIds: string[]
  hiddenTeacherIds: string[]
  hideClassTypeNames: boolean
  hideTeacherNames: boolean
}

export type StoryClassRow = StoryClassCandidate & {
  /** For "same teacher" when a reply DM suggests other classes. */
  teacherId?: string
  name: string
  timeZone: string
  teacherFirstName: string | null
  locationName: string | null
}

export async function loadStoryStudio(studioId: string): Promise<StoryStudioInfo | null> {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      name: true,
      subdomain: true,
      country: true,
      timezone: true,
      primaryColor: true,
      logoUrl: true,
      brandingConfig: { select: { primaryColor: true, canvasColor: true, textPrimary: true, logoUrl: true } },
      typographyConfig: {
        select: {
          displayFontKey: true,
          bodyFontKey: true,
          displayFontFamily: true,
          bodyFontFamily: true,
          displayFontSourceUrl: true,
          bodyFontSourceUrl: true,
        },
      },
      _count: { select: { locations: { where: { isActive: true } } } },
      appConfig: { select: { bookingFlowConfig: true } },
    },
  })
  if (!studio) return null
  const presentation = resolveBookingFlowPresentationConfig(studio.appConfig?.bookingFlowConfig)
  const hiddenEventClassTypeIds = await loadHiddenEventClassTypeIds(studio.id)
  return {
    id: studio.id,
    name: studio.name,
    subdomain: studio.subdomain,
    country: studio.country,
    timeZone: resolveStudioTimeZone({ studioTimeZone: studio.timezone, country: studio.country }),
    primaryColor: studio.primaryColor,
    logoUrl: studio.logoUrl,
    brandingConfig: studio.brandingConfig,
    typographyConfig: studio.typographyConfig,
    activeLocationCount: studio._count.locations,
    hiddenClassTypeIds: [...new Set([...presentation.hiddenClassTypeIds, ...hiddenEventClassTypeIds])],
    hiddenTeacherIds: presentation.hiddenTeacherIds,
    hideClassTypeNames: presentation.hideClassTypeNames,
    hideTeacherNames: presentation.hideTeacherNames,
  }
}

/** Upcoming classes that could get a story, with places taken counted the way every "is it full?" check counts them. */
export async function loadStoryClasses(studio: StoryStudioInfo, now: Date, horizonHours: number): Promise<StoryClassRow[]> {
  const sessions = await db.classSession.findMany({
    where: {
      studioId: studio.id,
      startTime: { gte: new Date(now.getTime() + MIN_MINUTES_BEFORE_START * 60000), lte: new Date(now.getTime() + horizonHours * 3600000) },
      capacity: { gt: 0 },
      ...NOT_CANCELLED_BY_STUDIO,
      ...(studio.hiddenClassTypeIds.length ? { classTypeId: { notIn: studio.hiddenClassTypeIds } } : {}),
      ...(studio.hiddenTeacherIds.length ? { teacherId: { notIn: studio.hiddenTeacherIds } } : {}),
    },
    select: {
      id: true,
      startTime: true,
      capacity: true,
      timezone: true,
      classTypeId: true,
      teacherId: true,
      locationId: true,
      classType: { select: { name: true } },
      teacher: { select: { user: { select: { firstName: true } } } },
      location: { select: { name: true, timezone: true } },
    },
    orderBy: { startTime: "asc" },
    take: 400,
  })
  if (sessions.length === 0) return []
  const counts = await db.booking.groupBy({
    by: ["classSessionId"],
    where: { classSessionId: { in: sessions.map((session) => session.id) }, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } },
    _count: { _all: true },
  })
  const booked = new Map(counts.map((row) => [row.classSessionId, row._count._all]))
  return sessions.map((session) => ({
    id: session.id,
    startTime: session.startTime,
    capacity: session.capacity,
    booked: booked.get(session.id) ?? 0,
    classTypeId: session.classTypeId,
    teacherId: session.teacherId,
    locationId: session.locationId,
    // The same stand-ins the booking page uses when the studio hides names.
    name: studio.hideClassTypeNames ? "Class" : session.classType.name,
    timeZone: resolveClassSessionTimeZone({
      classSessionTimeZone: session.timezone,
      locationTimeZone: session.location.timezone,
      studioTimeZone: studio.timeZone,
      country: studio.country,
    }),
    teacherFirstName: studio.hideTeacherNames ? null : session.teacher.user.firstName || null,
    locationName: session.location.name || null,
  }))
}

export async function countStoriesToday(studio: StoryStudioInfo, now: Date) {
  return db.instagramStoryPost.count({
    where: {
      studioId: studio.id,
      createdAt: { gte: studioDayStartUtc(now, studio.timeZone) },
      status: { in: [...STORY_POST_COUNTED_STATUSES] },
    },
  })
}

/** Classes that have already been on any story, with when the latest one was made. */
export async function loadClassesAlreadyInStories(studioId: string, classIds: string[]) {
  if (classIds.length === 0) return new Map<string, Date>()
  const rows = await db.instagramStoryPost.findMany({
    where: { studioId, OR: [{ classSessionId: { in: classIds } }, { classSessionIds: { hasSome: classIds } }] },
    select: { classSessionId: true, classSessionIds: true, createdAt: true },
  })
  const wanted = new Set(classIds)
  const latest = new Map<string, Date>()
  for (const row of rows) {
    for (const id of storyPostClassIds(row)) {
      if (!wanted.has(id)) continue
      const seen = latest.get(id)
      if (!seen || seen.getTime() < row.createdAt.getTime()) latest.set(id, row.createdAt)
    }
  }
  return latest
}

/** What the sweep would do for this studio right now (also shown to the owner as "Coming up"). */
export async function planStudioStories(params: {
  studio: StoryStudioInfo
  settings: StorySettings
  rules: StoredStoryRule[]
  now: Date
  horizonHours: number
}) {
  const classes = await loadStoryClasses(params.studio, params.now, params.horizonHours)
  // The rules never post a class that has already been on a story, theirs or the owner's.
  const posted = await loadClassesAlreadyInStories(params.studio.id, classes.map((row) => row.id))
  const postsToday = await countStoriesToday(params.studio, params.now)
  const plan = planStoryRun({
    now: params.now,
    timeZone: params.studio.timeZone,
    settings: params.settings,
    rules: params.rules,
    candidates: classes,
    postedClassIds: new Set(posted.keys()),
    postsToday,
  })
  return { plan, classes: new Map(classes.map((row) => [row.id, row])), postsToday }
}

export function buildStoryDesignForClasses(params: {
  studio: StoryStudioInfo
  settings: Pick<StorySettings, "design" | "callToAction" | "headline">
  classRows: StoryClassRow[]
  shortCode: string
  /** Plain when left out. */
  background?: StoryBackground
}) {
  return buildStoryDesign({
    background: params.background,
    style: params.settings.design,
    callToAction: params.settings.callToAction,
    headline: params.settings.headline,
    brand: params.studio,
    timeZone: params.classRows[0]?.timeZone ?? params.studio.timeZone,
    appBaseUrl: getAppBaseUrl(),
    shortCode: params.shortCode,
    classes: params.classRows.map((row) => ({
      id: row.id,
      name: row.name,
      startTime: row.startTime,
      timeZone: row.timeZone,
      capacity: row.capacity,
      booked: row.booked,
      teacherFirstName: row.teacherFirstName,
      locationName: row.locationName,
      showLocation: params.studio.activeLocationCount > 1,
    })),
  })
}

function reasonClasses(studio: StoryStudioInfo, rows: StoryClassRow[], rules?: Map<string, StoredStoryRule>) {
  const usStyle = usesUsDateStyle(studio.country)
  return rows.map((row) => ({
    className: row.name,
    booked: row.booked,
    capacity: row.capacity,
    startTime: row.startTime,
    dateLabel: storyDateLabel(row.startTime, row.timeZone, usStyle),
    timeLabel: storyTimeLabel(row.startTime, row.timeZone),
    rule: rules?.get(row.id),
  }))
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

export type StorySource = "RULE" | "OWNER"

type ClaimResult = { post: PostRow; refusal?: undefined } | { post: null; refusal: "story_in_progress" | "already_on_a_story" | "no_short_code" }

/**
 * Takes the classes for a story. Under a per-studio lock: only one story is ever on its way at a
 * time, and the rules never take a class that has been on any story before (the owner may).
 */
async function claimStoryPost(params: {
  studio: StoryStudioInfo
  settings: StorySettings
  classRows: StoryClassRow[]
  source: StorySource
  reason: string
  rules?: StoredStoryRule[]
  createdById?: string | null
  accountId: string | null
  now: Date
  background?: StoryBackground
}): Promise<ClaimResult> {
  const rows = [...params.classRows].sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  const classIds = rows.map((row) => row.id)
  const ruleNames = [...new Set((params.rules ?? []).map((rule) => rule.name))]
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const shortCode = generateStoryShortCode()
    try {
      const created = await db.$transaction(async (tx) => {
        // One story at a time per studio, even if a manual run overlaps the scheduled one.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`instagram-stories:${params.studio.id}`}))::text`
        const inFlight = await tx.instagramStoryPost.count({ where: { studioId: params.studio.id, status: { in: ["POSTING", "WAITING", "RETRYING"] } } })
        if (inFlight > 0) return "story_in_progress" as const
        if (params.source === "RULE") {
          const already = await tx.instagramStoryPost.count({
            where: { studioId: params.studio.id, OR: [{ classSessionId: { in: classIds } }, { classSessionIds: { hasSome: classIds } }] },
          })
          if (already > 0) return "already_on_a_story" as const
        }
        return tx.instagramStoryPost.create({
          data: {
            studioId: params.studio.id,
            classSessionId: rows[0].id,
            classSessionIds: classIds,
            source: params.source,
            createdById: params.createdById ?? null,
            classStartTime: rows[0].startTime,
            status: "POSTING",
            reason: params.reason,
            ruleId: params.rules?.[0]?.id ?? null,
            ruleName: ruleNames.length ? ruleNames.join(", ").slice(0, 200) : null,
            bookedAtPost: rows.reduce((sum, row) => sum + row.booked, 0),
            capacityAtPost: rows.reduce((sum, row) => sum + row.capacity, 0),
            design: buildStoryDesignForClasses({
              studio: params.studio,
              settings: params.settings,
              classRows: rows,
              shortCode,
              background: params.background,
            }) as unknown as Prisma.InputJsonValue,
            shortCode,
            accountId: params.accountId,
            nextAttemptAt: new Date(params.now.getTime() + LEASE_MS),
          },
        })
      })
      return typeof created === "string" ? { post: null, refusal: created } : { post: created }
    } catch (error) {
      // Only the short code is unique now: it clashed with another story's, so pick a new one.
      if (!isUniqueViolation(error)) throw error
    }
  }
  return { post: null, refusal: "no_short_code" }
}

type PostRow = Awaited<ReturnType<typeof db.instagramStoryPost.findFirstOrThrow>>

async function updatePost(id: string, data: Prisma.InstagramStoryPostUpdateInput) {
  return db.instagramStoryPost.update({ where: { id }, data })
}

/** Why a class must not be promoted any more, or null when it still can be. */
async function classStopReason(classSessionId: string, now: Date) {
  const session = await db.classSession.findUnique({ where: { id: classSessionId }, select: { startTime: true, capacity: true, notes: true } })
  if (!session) return "Not posted: the class was removed from the timetable."
  if (isCancelledByStudio(session.notes) || session.capacity <= 0) return "Not posted: the class was cancelled."
  if (session.startTime.getTime() - now.getTime() < 30 * 60000) return "Not posted: it was too close to the class start."
  const taken = await db.booking.count({ where: { classSessionId, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } } })
  if (taken >= session.capacity) return "Not posted: the class filled up first."
  return null
}

/** Why a story that is under way must not go up any more: for several classes, only when none can be booked. */
async function storyStopReason(post: PostRow, now: Date) {
  const ids = storyPostClassIds(post)
  if (ids.length === 1) return classStopReason(ids[0], now)
  const reasons = await Promise.all(ids.map((id) => classStopReason(id, now)))
  return reasons.every(Boolean) ? "Not posted: every class in it filled up, was cancelled or was too close to its start." : null
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Instagram refused the studio's login: mark the connection as logged out, so the sweep stops
 * (instead of trying a new class every run) and the tab asks the owner to reconnect.
 */
async function markLoginRefused(account: StoryInstagramAccount, failure: { tokenInvalid: boolean }) {
  if (!failure.tokenInvalid) return
  await db.socialMediaAccount.update({ where: { id: account.id }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } }).catch(() => null)
}

/** Instagram calls give up after 15 seconds; never start one that could run past the job's time limit. */
const CALL_BUDGET_MS = 16000
const hasTimeFor = (deadline: number, extraMs = 0) => Date.now() + CALL_BUDGET_MS + extraMs <= deadline

/** Hands a class back when nothing reached Instagram, so the rules can pick it again later. */
async function releaseClaim(postId: string) {
  await db.instagramStoryPost.deleteMany({ where: { id: postId, status: { in: ["POSTING", "WAITING", "RETRYING"] } } })
  return null
}

/**
 * Moves one story on as far as it can go in this run: make the container, wait for Instagram to
 * finish it, publish it. Safe to repeat: a published container is recognised, never published twice.
 * In quiet hours nothing new goes up from the rules: an unpublished story is handed back and picked
 * again later. A story the owner posted from the tab is theirs to time, so quiet hours don't apply.
 */
export async function continueStoryPost(
  post: PostRow,
  account: StoryInstagramAccount | null,
  now: Date,
  deadline: number,
  options: { quiet?: boolean } = {}
) {
  // A story may already be live even if its reply was lost: ask Instagram before anything else.
  if (post.containerId && account && hasTimeFor(deadline)) {
    const first = await getContainerStatus({ containerId: post.containerId, accessToken: account.accessToken })
    if (first.ok && first.status === "PUBLISHED") {
      return updatePost(post.id, { status: "POSTED", postedAt: post.postedAt ?? new Date(), nextAttemptAt: null, errorMessage: null })
    }
  }
  const stop = await storyStopReason(post, now)
  if (stop) return updatePost(post.id, { status: "SKIPPED", errorMessage: stop, nextAttemptAt: null })
  if (!account) return updatePost(post.id, { status: "SKIPPED", errorMessage: "Not posted: Instagram is no longer connected.", nextAttemptAt: null })
  if (options.quiet && post.source !== "OWNER") return releaseClaim(post.id)
  if (now.getTime() - post.createdAt.getTime() > GIVE_UP_AFTER_MS) {
    return updatePost(post.id, { status: "FAILED", errorMessage: post.errorMessage || "Instagram did not finish the story in time.", nextAttemptAt: null })
  }

  let containerId = post.containerId
  let attempts = post.attempts
  if (!containerId) {
    if (attempts >= MAX_ATTEMPTS) return updatePost(post.id, { status: "FAILED", nextAttemptAt: null })
    if (!hasTimeFor(deadline)) return updatePost(post.id, { nextAttemptAt: now })
    const imageUrl = buildStoryImageUrl(getAppBaseUrl(), post.id)
    if (!imageUrl) return updatePost(post.id, { status: "FAILED", errorMessage: "The story picture address could not be made (no signing secret).", nextAttemptAt: null })
    attempts += 1
    const created = await createStoryContainer({ igUserId: account.platformUserId, accessToken: account.accessToken, imageUrl })
    if (!created.ok) {
      await markLoginRefused(account, created)
      const retry = created.transient && attempts < MAX_ATTEMPTS
      return updatePost(post.id, {
        attempts,
        status: retry ? "RETRYING" : "FAILED",
        errorMessage: created.error,
        nextAttemptAt: retry ? new Date(now.getTime() + RETRY_MS) : null,
      })
    }
    containerId = created.containerId
    await updatePost(post.id, { attempts, containerId, status: "WAITING", accountId: account.id, errorMessage: null })
  }

  // Instagram usually finishes a picture within seconds. Two looks in this run, then once a run.
  for (const wait of [3000, 12000]) {
    // Room for the wait, a status check and a publish.
    if (!hasTimeFor(deadline, wait + CALL_BUDGET_MS)) break
    await sleep(wait)
    const status = await getContainerStatus({ containerId, accessToken: account.accessToken })
    if (!status.ok) {
      if (status.transient) continue
      await markLoginRefused(account, status)
      return updatePost(post.id, { status: "FAILED", errorMessage: status.error, nextAttemptAt: null })
    }
    if (status.status === "PUBLISHED") {
      return updatePost(post.id, { status: "POSTED", postedAt: post.postedAt ?? new Date(), nextAttemptAt: null, errorMessage: null })
    }
    if (status.status === "ERROR" || status.status === "EXPIRED") {
      const retry = attempts < MAX_ATTEMPTS
      return updatePost(post.id, {
        status: retry ? "RETRYING" : "FAILED",
        containerId: null,
        errorMessage: `Instagram could not use the story picture (${status.detail || status.status}).`,
        nextAttemptAt: retry ? new Date(now.getTime() + RETRY_MS) : null,
      })
    }
    if (status.status !== "FINISHED") continue

    const published = await publishStoryContainer({ igUserId: account.platformUserId, accessToken: account.accessToken, containerId })
    if (published.ok) {
      return updatePost(post.id, { status: "POSTED", mediaId: published.mediaId, postedAt: new Date(), nextAttemptAt: null, errorMessage: null })
    }
    await markLoginRefused(account, published)
    if (!published.transient) return updatePost(post.id, { status: "FAILED", errorMessage: published.error, nextAttemptAt: null })
    return updatePost(post.id, { status: "WAITING", errorMessage: published.error, nextAttemptAt: new Date(Date.now() + 60000) })
  }
  return updatePost(post.id, { status: "WAITING", nextAttemptAt: new Date(Date.now() + 60000) })
}

/** Takes a story that is waiting for its turn, so two overlapping runs can never work on it together. */
async function leasePost(id: string, now: Date) {
  const leased = await db.instagramStoryPost.updateMany({
    where: { id, status: { in: ["POSTING", "WAITING", "RETRYING"] }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    data: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
  })
  return leased.count === 1
}

export async function ensureRepliesReady(studioId: string, account: StoryInstagramAccount, repliesReadyAt: Date | null, now: Date) {
  // Once a week is plenty: Meta keeps the subscription until the account disconnects the app.
  if (repliesReadyAt && now.getTime() - repliesReadyAt.getTime() < 7 * 24 * 3600000) return
  const result = await subscribeAccountToMessages(account.accessToken)
  if (result.ok) await markStoryRepliesReady(studioId, now)
  else console.warn("[instagram-stories] Could not turn on story replies", { studioId, error: result.error })
}

export type StudioStoryRunResult = {
  studioId: string
  skipped?: string
  continued?: number
  posted?: { postId: string; classSessionId: string; status: string } | null
  waiting?: Record<string, number>
}

export async function runStudioStories(studioId: string, now: Date, deadline: number, mode: StoryTransportMode = resolveStoryTransportMode()): Promise<StudioStoryRunResult> {
  const setup = await loadStorySetup(studioId)
  // Anything already under way is finished first, even with the owner's automatic switch off:
  // a story the owner posted from the tab may still be waiting for Instagram.
  const pending = await db.instagramStoryPost.findMany({
    where: { studioId, status: { in: ["POSTING", "WAITING", "RETRYING"] }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    orderBy: { createdAt: "asc" },
    take: 5,
  })
  if (!setup.settings.isActive && pending.length === 0) return { studioId, skipped: "owner_switch_off" }
  const { account, state } = await loadStudioInstagramAccount(studioId)
  if (mode === "live" && !account && pending.length === 0) return { studioId, skipped: `instagram_${state}` }
  if (mode === "live" && account && setup.settings.callToAction === "REPLY") await ensureRepliesReady(studioId, account, setup.repliesReadyAt, now)

  const studio = await loadStoryStudio(studioId)
  if (!studio) return { studioId, skipped: "studio_missing" }
  const quiet = isInQuietHours(now, studio.timeZone, setup.settings.quietStart, setup.settings.quietEnd)

  let continued = 0
  let wentUpThisRun = false
  for (const post of pending) {
    if (Date.now() > deadline) break
    if (!(await leasePost(post.id, now))) continue
    continued += 1
    const result =
      mode === "log-only"
        ? quiet && post.source !== "OWNER"
          ? await releaseClaim(post.id)
          : await updatePost(post.id, { status: "SIMULATED", postedAt: now, nextAttemptAt: null })
        : await continueStoryPost(post, account, now, deadline, { quiet })
    if (result && (result.status === "POSTED" || result.status === "SIMULATED")) wentUpThisRun = true
  }
  // One story at a time: nothing new while another is still on its way or has just gone up.
  const inFlight = await db.instagramStoryPost.count({ where: { studioId, status: { in: ["POSTING", "WAITING", "RETRYING"] } } })
  if (wentUpThisRun || inFlight > 0) return { studioId, continued, posted: null, skipped: inFlight > 0 ? "story_in_progress" : undefined }
  if (!setup.settings.isActive) return { studioId, continued, posted: null, skipped: "owner_switch_off" }
  if (mode === "live" && !account) return { studioId, continued, posted: null, skipped: `instagram_${state}` }

  const rules = setup.rules.filter((rule) => rule.isActive)
  if (rules.length === 0) return { studioId, skipped: "no_active_rules", continued }

  const horizonHours = Math.min(STORY_LIMITS.hoursBefore.max, Math.max(...rules.map((rule) => rule.hoursBefore)))
  const { plan, classes } = await planStudioStories({ studio, settings: setup.settings, rules, now, horizonHours })
  const waiting: Record<string, number> = {}
  for (const item of plan) if (item.decision !== "post") waiting[item.decision] = (waiting[item.decision] || 0) + 1
  // The soonest quiet class, and the next ones due if the owner groups classes into one story.
  const chosen = plan
    .filter((item) => item.decision === "post")
    .map((item) => ({ item, row: classes.get(item.classId) }))
    .filter((entry): entry is { item: StoryPlanItem<StoredStoryRule>; row: StoryClassRow } => Boolean(entry.row))
  if (chosen.length === 0 || Date.now() > deadline) return { studioId, continued, posted: null, waiting }

  const rows = chosen.map((entry) => entry.row)
  const reason =
    chosen.length === 1
      ? describeStoryReason({ className: rows[0].name, booked: rows[0].booked, capacity: rows[0].capacity, startTime: rows[0].startTime, now, rule: chosen[0].item.rule })
      : describeGroupStoryReason(reasonClasses(studio, rows, new Map(chosen.map((entry) => [entry.row.id, entry.item.rule]))))
  // The studio's usual background: plain, its chosen photo, or the next photo in turn.
  const background = await resolveStoryBackground(studioId)
  const claim = await claimStoryPost({
    studio,
    settings: setup.settings,
    classRows: rows,
    source: "RULE",
    reason,
    rules: chosen.map((entry) => entry.item.rule),
    accountId: account?.id ?? null,
    now,
    background: background.background,
  })
  const post = claim.post
  if (!post) return { studioId, continued, posted: null, waiting }
  await background.advance()
  const finished =
    mode === "log-only"
      ? await updatePost(post.id, { status: "SIMULATED", postedAt: now, nextAttemptAt: null })
      : await continueStoryPost(post, account, now, deadline)
  return { studioId, continued, posted: { postId: post.id, classSessionId: post.classSessionId, status: finished?.status ?? "RELEASED" }, waiting }
}

const ACCOUNT_STATE_MESSAGES: Record<Exclude<StoryAccountState, "ready">, string> = {
  not_connected: "Connect your studio's Instagram account first (Tools & Automation tab).",
  expired: "Instagram has logged your account out. Reconnect it on the Tools & Automation tab.",
  test_mode: "Instagram is connected in test mode, so stories can't be posted yet.",
}

/**
 * "Post story" on the tab: the classes the owner ticked go into one story now. The owner's
 * automatic switch, quiet hours and the stories-a-day limit don't apply (it is their own post), but
 * it does count towards the day's limit for automatic stories. A class can be picked again even if
 * it was on an earlier story. Only one story is on its way at a time.
 */
export async function postOwnerStory(params: {
  studioId: string
  userId: string
  ownerName: string | null
  classSessionIds: string[]
  /** The background the owner picked for this story (their usual one when left out). */
  background?: StoryBackgroundChoice
  now?: Date
  deadline: number
  mode?: StoryTransportMode
}) {
  const now = params.now ?? new Date()
  const mode = params.mode ?? resolveStoryTransportMode()
  const setup = await loadStorySetup(params.studioId)
  const { account, state } = await loadStudioInstagramAccount(params.studioId)
  if (mode === "live" && !account) throw new StoryInputError(ACCOUNT_STATE_MESSAGES[state as Exclude<StoryAccountState, "ready">] ?? "Instagram isn't ready.", 409)
  const studio = await loadStoryStudio(params.studioId)
  if (!studio) throw new StoryInputError("Studio not found.", 404)

  // The same list the picker shows: on the booking page, not cancelled, more than an hour away.
  const open = new Map((await loadStoryClasses(studio, now, STORY_LIMITS.pickHorizonHours)).map((row) => [row.id, row]))
  const rows: StoryClassRow[] = []
  for (const id of params.classSessionIds) {
    const row = open.get(id)
    if (!row) {
      throw new StoryInputError(
        "One of the picked classes can't go on a story any more: it may have been cancelled, be hidden from your booking page, or start within the hour."
      )
    }
    if (row.booked >= row.capacity) throw new StoryInputError(`${row.name} at ${storyTimeLabel(row.startTime, row.timeZone)} is full now. Untick it and try again.`)
    rows.push(row)
  }
  rows.sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  // "Reply to book" needs Instagram to pass replies on; set that up first, and never let it stop the post.
  if (mode === "live" && account && setup.settings.callToAction === "REPLY") {
    await ensureRepliesReady(params.studioId, account, setup.repliesReadyAt, now).catch((error) =>
      console.warn("[instagram-stories] Could not turn on story replies", { studioId: params.studioId, error: error instanceof Error ? error.message : error })
    )
  }

  const background = await resolveStoryBackground(params.studioId, params.background ?? "DEFAULT")
  const claim = await claimStoryPost({
    studio,
    settings: setup.settings,
    classRows: rows,
    source: "OWNER",
    reason: describeOwnerStoryReason(reasonClasses(studio, rows), params.ownerName),
    createdById: params.userId,
    accountId: account?.id ?? null,
    now,
    background: background.background,
  })
  if (claim.post) await background.advance()
  if (!claim.post) {
    throw new StoryInputError(
      claim.refusal === "story_in_progress" ? "Another story is still on its way to Instagram. Try again in a minute." : "Could not start the story. Try again.",
      409
    )
  }
  const finished =
    mode === "log-only"
      ? await updatePost(claim.post.id, { status: "SIMULATED", postedAt: now, nextAttemptAt: null })
      : await continueStoryPost(claim.post, account, now, params.deadline)
  return { postId: claim.post.id, status: finished?.status ?? "RELEASED" }
}

/**
 * Keeps every connected Instagram login alive. Long-lived logins run out after 60 days unless they
 * are renewed, and nothing else renews them. Production only; a few per run.
 */
export async function refreshInstagramLogins(now: Date, deadline: number, mode: StoryTransportMode = resolveStoryTransportMode()) {
  if (mode !== "live") return { refreshed: 0, failed: 0 }
  const due = await db.socialMediaAccount.findMany({
    where: {
      platform: SocialPlatform.INSTAGRAM,
      isActive: true,
      NOT: { accessToken: "mock_token" },
      // Read the clock afresh: a login refused earlier in this run is already marked as ended.
      tokenExpiresAt: { gt: new Date(), lt: new Date(now.getTime() + 45 * 24 * 3600000) },
      // Meta renews a login only once it is a day old; a failed attempt also waits a day.
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(now.getTime() - 24 * 3600000) } }],
    },
    select: { id: true, accessToken: true, tokenExpiresAt: true },
    orderBy: { tokenExpiresAt: "asc" },
    take: 5,
  })
  let refreshed = 0
  let failed = 0
  for (const account of due) {
    if (Date.now() > deadline) break
    if (!hasTimeFor(deadline)) break
    const result = await refreshInstagramToken(account.accessToken)
    if (!result.ok) {
      failed += 1
      console.warn("[instagram-stories] Could not renew an Instagram login", { accountId: account.id, error: result.error })
      await db.socialMediaAccount.update({
        where: { id: account.id },
        // A refused login is marked as ended (the studio is asked to reconnect); anything else waits a day.
        data: result.tokenInvalid ? { tokenExpiresAt: new Date(Date.now() - 1000), lastSyncedAt: now } : { lastSyncedAt: now },
      })
      continue
    }
    await db.socialMediaAccount.update({
      where: { id: account.id },
      data: {
        accessToken: result.accessToken,
        tokenExpiresAt: result.expiresInSeconds > 0 ? new Date(now.getTime() + result.expiresInSeconds * 1000) : account.tokenExpiresAt,
        lastSyncedAt: now,
      },
    })
    refreshed += 1
  }
  return { refreshed, failed }
}

export async function runInstagramStorySweep(now = new Date(), budgetMs = 42_000) {
  const deadline = Date.now() + budgetMs
  let studioIds: string[] = []
  try {
    const settings = await db.studioFeatureSetting.findMany({ where: { key: AUTO_STORIES_SWITCH }, select: { studioId: true, value: true } })
    studioIds = settings.filter((setting) => setting.value === true).map((setting) => setting.studioId)
  } catch (error) {
    if (!isMissingStorySchema(error)) throw error
  }
  const results: (StudioStoryRunResult | { studioId: string; error: string })[] = []
  for (const studioId of studioIds) {
    if (Date.now() > deadline) break
    try {
      results.push(await runStudioStories(studioId, now, deadline))
    } catch (error) {
      if (isMissingStorySchema(error)) {
        results.push({ studioId, skipped: "database_update_missing" })
        continue
      }
      console.error("[instagram-stories] Sweep failed for studio", studioId, error)
      results.push({ studioId, error: error instanceof Error ? error.message : "Sweep failed" })
    }
  }
  let logins = { refreshed: 0, failed: 0 }
  try {
    logins = await refreshInstagramLogins(now, deadline)
  } catch (error) {
    console.error("[instagram-stories] Login renewal failed", error)
  }
  return { mode: resolveStoryTransportMode(), studios: studioIds.length, results, logins }
}

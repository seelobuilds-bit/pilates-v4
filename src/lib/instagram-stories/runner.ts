import { Prisma, SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { NOT_CANCELLED_BY_STUDIO, PLACE_HOLDING_BOOKING_STATUSES, isCancelledByStudio } from "@/lib/class-capacity"
import { loadHiddenEventClassTypeIds } from "@/lib/class-event-visibility"
import { getAppBaseUrl } from "@/lib/studio-links"
import { resolveClassSessionTimeZone, resolveStudioTimeZone } from "@/lib/timezone"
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
  describeStoryReason,
  generateStoryShortCode,
  isInQuietHours,
  planStoryRun,
  studioDayStartUtc,
  type StoryClassCandidate,
  type StoryPlanItem,
  type StorySettings,
} from "./logic"
import { isMissingStorySchema, loadStorySetup, loadStudioInstagramAccount, markStoryRepliesReady, type StoredStoryRule, type StoryInstagramAccount } from "./store"

// The every-ten-minutes sweep behind auto stories (/api/cron/instagram-stories). For each studio
// with CURRENT's "Auto stories" switch on and the owner's own switch on, it finishes any story
// already under way, then posts at most one new story. A class is only ever posted once (the log
// has one row per class), never when it is cancelled, full or less than an hour away, never in
// quiet hours and never past the studio's stories-a-day limit. Times are the studio's own.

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

/** What the sweep would do for this studio right now (also shown to the owner as "Coming up"). */
export async function planStudioStories(params: {
  studio: StoryStudioInfo
  settings: StorySettings
  rules: StoredStoryRule[]
  now: Date
  horizonHours: number
}) {
  const classes = await loadStoryClasses(params.studio, params.now, params.horizonHours)
  const posted = classes.length
    ? await db.instagramStoryPost.findMany({ where: { classSessionId: { in: classes.map((row) => row.id) } }, select: { classSessionId: true } })
    : []
  const postsToday = await countStoriesToday(params.studio, params.now)
  const plan = planStoryRun({
    now: params.now,
    timeZone: params.studio.timeZone,
    settings: params.settings,
    rules: params.rules,
    candidates: classes,
    postedClassIds: new Set(posted.map((row) => row.classSessionId)),
    postsToday,
  })
  return { plan, classes: new Map(classes.map((row) => [row.id, row])), postsToday }
}

export function buildStoryDesignForClass(params: {
  studio: StoryStudioInfo
  settings: Pick<StorySettings, "design" | "callToAction" | "headline">
  classRow: StoryClassRow
  shortCode: string
}) {
  return buildStoryDesign({
    style: params.settings.design,
    callToAction: params.settings.callToAction,
    headline: params.settings.headline,
    brand: params.studio,
    timeZone: params.classRow.timeZone,
    appBaseUrl: getAppBaseUrl(),
    shortCode: params.shortCode,
    classInfo: {
      name: params.classRow.name,
      startTime: params.classRow.startTime,
      capacity: params.classRow.capacity,
      booked: params.classRow.booked,
      teacherFirstName: params.classRow.teacherFirstName,
      locationName: params.classRow.locationName,
      showLocation: params.studio.activeLocationCount > 1,
    },
  })
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

/** Takes the class for a story. The one-row-per-class rule means a second run can never post it again. */
async function claimStoryPost(params: {
  studio: StoryStudioInfo
  settings: StorySettings
  classRow: StoryClassRow
  item: StoryPlanItem<StoredStoryRule>
  accountId: string | null
  now: Date
}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const shortCode = generateStoryShortCode()
    try {
      return await db.$transaction(async (tx) => {
        // One story at a time per studio, even if a manual run overlaps the scheduled one.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`instagram-stories:${params.studio.id}`}))::text`
        const inFlight = await tx.instagramStoryPost.count({ where: { studioId: params.studio.id, status: { in: ["POSTING", "WAITING", "RETRYING"] } } })
        if (inFlight > 0) return null
        return tx.instagramStoryPost.create({
        data: {
          studioId: params.studio.id,
          classSessionId: params.classRow.id,
          classStartTime: params.classRow.startTime,
          status: "POSTING",
          reason: describeStoryReason({
            className: params.classRow.name,
            booked: params.classRow.booked,
            capacity: params.classRow.capacity,
            startTime: params.classRow.startTime,
            now: params.now,
            rule: params.item.rule,
          }),
          ruleId: params.item.rule.id,
          ruleName: params.item.rule.name,
          bookedAtPost: params.classRow.booked,
          capacityAtPost: params.classRow.capacity,
          design: buildStoryDesignForClass({ studio: params.studio, settings: params.settings, classRow: params.classRow, shortCode }) as unknown as Prisma.InputJsonValue,
          shortCode,
          accountId: params.accountId,
          nextAttemptAt: new Date(params.now.getTime() + LEASE_MS),
        },
        })
      })
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
      const taken = await db.instagramStoryPost.findUnique({ where: { classSessionId: params.classRow.id }, select: { id: true } })
      if (taken) return null
      // Otherwise the short code clashed with another story's; pick a new one.
    }
  }
  return null
}

type PostRow = Awaited<ReturnType<typeof db.instagramStoryPost.findFirstOrThrow>>

async function updatePost(id: string, data: Prisma.InstagramStoryPostUpdateInput) {
  return db.instagramStoryPost.update({ where: { id }, data })
}

/** Why a story that is under way must not go up any more, or null when it still should. */
async function classStopReason(classSessionId: string, now: Date) {
  const session = await db.classSession.findUnique({ where: { id: classSessionId }, select: { startTime: true, capacity: true, notes: true } })
  if (!session) return "Not posted: the class was removed from the timetable."
  if (isCancelledByStudio(session.notes) || session.capacity <= 0) return "Not posted: the class was cancelled."
  if (session.startTime.getTime() - now.getTime() < 30 * 60000) return "Not posted: it was too close to the class start."
  const taken = await db.booking.count({ where: { classSessionId, status: { in: [...PLACE_HOLDING_BOOKING_STATUSES] } } })
  if (taken >= session.capacity) return "Not posted: the class filled up first."
  return null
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
 * In quiet hours nothing new goes up: an unpublished story is handed back and picked again later.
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
  const stop = await classStopReason(post.classSessionId, now)
  if (stop) return updatePost(post.id, { status: "SKIPPED", errorMessage: stop, nextAttemptAt: null })
  if (!account) return updatePost(post.id, { status: "SKIPPED", errorMessage: "Not posted: Instagram is no longer connected.", nextAttemptAt: null })
  if (options.quiet) return releaseClaim(post.id)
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

async function ensureRepliesReady(studioId: string, account: StoryInstagramAccount, repliesReadyAt: Date | null, now: Date) {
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
  if (!setup.settings.isActive) return { studioId, skipped: "owner_switch_off" }
  const { account, state } = await loadStudioInstagramAccount(studioId)
  if (mode === "live" && !account) return { studioId, skipped: `instagram_${state}` }
  if (mode === "live" && account && setup.settings.callToAction === "REPLY") await ensureRepliesReady(studioId, account, setup.repliesReadyAt, now)

  const studio = await loadStoryStudio(studioId)
  if (!studio) return { studioId, skipped: "studio_missing" }
  const quiet = isInQuietHours(now, studio.timeZone, setup.settings.quietStart, setup.settings.quietEnd)

  // Finish anything already under way first.
  const pending = await db.instagramStoryPost.findMany({
    where: { studioId, status: { in: ["POSTING", "WAITING", "RETRYING"] }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    orderBy: { createdAt: "asc" },
    take: 5,
  })
  let continued = 0
  let wentUpThisRun = false
  for (const post of pending) {
    if (Date.now() > deadline) break
    if (!(await leasePost(post.id, now))) continue
    continued += 1
    const result =
      mode === "log-only"
        ? quiet
          ? await releaseClaim(post.id)
          : await updatePost(post.id, { status: "SIMULATED", postedAt: now, nextAttemptAt: null })
        : await continueStoryPost(post, account, now, deadline, { quiet })
    if (result && (result.status === "POSTED" || result.status === "SIMULATED")) wentUpThisRun = true
  }
  // One story at a time: nothing new while another is still on its way or has just gone up.
  const inFlight = await db.instagramStoryPost.count({ where: { studioId, status: { in: ["POSTING", "WAITING", "RETRYING"] } } })
  if (wentUpThisRun || inFlight > 0) return { studioId, continued, posted: null, skipped: inFlight > 0 ? "story_in_progress" : undefined }

  const rules = setup.rules.filter((rule) => rule.isActive)
  if (rules.length === 0) return { studioId, skipped: "no_active_rules", continued }

  const horizonHours = Math.min(STORY_LIMITS.hoursBefore.max, Math.max(...rules.map((rule) => rule.hoursBefore)))
  const { plan, classes } = await planStudioStories({ studio, settings: setup.settings, rules, now, horizonHours })
  const waiting: Record<string, number> = {}
  for (const item of plan) if (item.decision !== "post") waiting[item.decision] = (waiting[item.decision] || 0) + 1
  const next = plan.find((item) => item.decision === "post")
  const classRow = next ? classes.get(next.classId) : undefined
  if (!next || !classRow || Date.now() > deadline) return { studioId, continued, posted: null, waiting }

  const post = await claimStoryPost({ studio, settings: setup.settings, classRow, item: next, accountId: account?.id ?? null, now })
  if (!post) return { studioId, continued, posted: null, waiting }
  const finished =
    mode === "log-only"
      ? await updatePost(post.id, { status: "SIMULATED", postedAt: now, nextAttemptAt: null })
      : await continueStoryPost(post, account, now, deadline)
  return { studioId, continued, posted: { postId: post.id, classSessionId: post.classSessionId, status: finished?.status ?? "RELEASED" }, waiting }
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

// Vault video folders (26 Oct 2026): reading and writing folders, videos and members' watch
// progress for the website, the apps and the owner's dashboard. The rules themselves are in
// ./folder-logic. Free videos need only an account; paid ones need the Vault subscription.

import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { buildPublicStorageUrl } from "@/lib/storage"
import { currentVaultSubscriptionAccessWhere } from "@/lib/vault-access"
import { parseVaultCoursePaymentReference } from "@/lib/vault-subscription-safety"
import {
  SIGNED_OUT_VAULT_VIEWER,
  VAULT_FOLDER_MODULE_TITLE,
  classifyVaultVideoUrl,
  embedPlaybackFor,
  isFreeVaultVideo,
  isLegacyPaidVaultCourse,
  isStudioStorageObject,
  mergeVaultProgress,
  normalizeVaultVideoDuration,
  setVaultProgressDone,
  summarizeVaultVideoWatching,
  summarizeVaultWatchingByPerson,
  vaultFolderSlugBase,
  vaultVideoAccess,
  vaultWatchPercent,
  type VaultPlayback,
  type VaultProgressRecord,
  type VaultProgressReport,
  type VaultVideoAccess,
  type VaultViewerAccess,
} from "./folder-logic"
import { PLAYBACK_LINK_SECONDS, signStorageObject } from "./storage-links"
import {
  SMALLER_VIDEOS_SWITCH,
  forgetVaultVideoCopy,
  memberCopyPlayback,
  sendVaultVideoForCopy,
  vaultVideoCopyLabel,
} from "./video-copies"
import { getStudioFeatures } from "@/lib/studio-features/store"

const SUPABASE_URL = process.env.SUPABASE_URL

const MEMBER_FOLDER_AUDIENCES = ["CLIENTS", "ALL"] as const

const folderCourseSelect = {
  id: true,
  slug: true,
  title: true,
  description: true,
  thumbnailUrl: true,
  pricingType: true,
  includeInSubscription: true,
  audience: true,
  isPublished: true,
  createdAt: true,
} satisfies Prisma.VaultCourseSelect

const folderVideoSelect = {
  id: true,
  title: true,
  description: true,
  order: true,
  videoUrl: true,
  videoDuration: true,
  isPreview: true,
  isPublished: true,
  muxAssetId: true,
  muxPlaybackId: true,
  muxStatus: true,
  muxSourceUrl: true,
  muxCheckedAt: true,
} satisfies Prisma.VaultLessonSelect

type FolderCourse = Prisma.VaultCourseGetPayload<{ select: typeof folderCourseSelect }>
type FolderVideoRow = Prisma.VaultLessonGetPayload<{ select: typeof folderVideoSelect }>

// ---------------------------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------------------------

/** What a signed-in member can watch beyond free videos: their Vault subscription and old paid courses. */
export async function loadVaultViewerAccess(studioId: string, clientId: string | null): Promise<VaultViewerAccess> {
  if (!clientId) return SIGNED_OUT_VAULT_VIEWER
  const now = new Date()
  const [subscriptions, paidEnrollments] = await Promise.all([
    db.vaultSubscriber.findMany({
      where: { clientId, plan: { studioId }, ...currentVaultSubscriptionAccessWhere(now) },
      select: { plan: { select: { audience: true } } },
    }),
    db.vaultEnrollment.findMany({
      where: {
        clientId,
        course: { studioId, pricingType: "ONE_TIME" },
        status: { in: ["ACTIVE", "COMPLETED"] },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        transactionId: { not: null },
      },
      select: { courseId: true, transactionId: true },
    }),
  ])

  // An old one-off purchase counts only with a settled provider payment, as on the course page.
  const paymentIdByCourse = new Map<string, string>()
  for (const enrollment of paidEnrollments) {
    const paymentId = parseVaultCoursePaymentReference(enrollment.transactionId)
    if (paymentId) paymentIdByCourse.set(enrollment.courseId, paymentId)
  }
  const verifiedPayments = paymentIdByCourse.size
    ? await db.payment.findMany({
        where: {
          id: { in: Array.from(paymentIdByCourse.values()) },
          studioId,
          clientId,
          status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] },
          providerAccountId: { not: null },
          providerTransactionId: { not: null },
        },
        select: { id: true },
      })
    : []
  const verified = new Set(verifiedPayments.map((payment) => payment.id))

  return {
    signedIn: true,
    subscribedAudiences: new Set(subscriptions.map((subscription) => subscription.plan.audience)),
    paidCourseIds: new Set(
      Array.from(paymentIdByCourse.entries())
        .filter(([, paymentId]) => verified.has(paymentId))
        .map(([courseId]) => courseId)
    ),
  }
}

/** Whether the studio sells a Vault subscription to members, so locked videos can offer Join. */
export async function studioSellsVaultToMembers(studioId: string) {
  const plan = await db.vaultSubscriptionPlan.findFirst({
    where: { studioId, isActive: true, audience: "CLIENTS" },
    select: { id: true },
  })
  return Boolean(plan)
}

function memberFolderWhere(studioId: string): Prisma.VaultCourseWhereInput {
  return { studioId, isPublished: true, audience: { in: [...MEMBER_FOLDER_AUDIENCES] } }
}

// A video's own Shown switch is the only control. Modules made in the old course editor were
// never published (it had no button for it), so filtering on them would hide old courses' videos.
const memberVideoWhere = {
  isPublished: true,
  videoUrl: { not: null },
} satisfies Prisma.VaultLessonWhereInput

async function loadFolderVideos(courseIds: string[], where: Prisma.VaultLessonWhereInput) {
  if (courseIds.length === 0) return new Map<string, FolderVideoRow[]>()
  const lessons = await db.vaultLesson.findMany({
    where: { ...where, module: { courseId: { in: courseIds } } },
    select: { ...folderVideoSelect, module: { select: { courseId: true, order: true } } },
  })
  // One list per folder: module order first (old courses), then the video's own order.
  lessons.sort((left, right) => left.module.order - right.module.order || left.order - right.order || left.id.localeCompare(right.id))
  const byCourse = new Map<string, FolderVideoRow[]>()
  for (const { module, ...lesson } of lessons) {
    const list = byCourse.get(module.courseId) || []
    list.push(lesson)
    byCourse.set(module.courseId, list)
  }
  return byCourse
}

type MemberProgress = Pick<VaultProgressRecord, "isCompleted" | "watchedPercent" | "lastPosition" | "watchedSeconds">

async function loadMemberProgress(studioId: string, clientId: string | null, lessonIds: string[]) {
  const byLesson = new Map<string, MemberProgress>()
  if (!clientId || lessonIds.length === 0) return byLesson
  const rows = await db.vaultProgress.findMany({
    where: { lessonId: { in: lessonIds }, enrollment: { clientId, course: { studioId } } },
    select: { lessonId: true, isCompleted: true, watchedPercent: true, lastPosition: true, watchedSeconds: true },
  })
  for (const row of rows) byLesson.set(row.lessonId, row)
  return byLesson
}

export type MemberVaultVideo = {
  id: string
  title: string
  description: string | null
  durationSeconds: number | null
  isFree: boolean
  access: VaultVideoAccess
  isDone: boolean
  watchedPercent: number
  resumeSeconds: number
  /** How far normal playback has got; players only count new watching from here. */
  watchedSeconds: number
}

export type MemberVaultFolderSummary = {
  id: string
  slug: string
  title: string
  description: string | null
  thumbnailUrl: string | null
  videoCount: number
  doneCount: number
  lockedCount: number
  freeCount: number
  isLegacyPaidCourse: boolean
}

function toMemberVideo(course: FolderCourse, video: FolderVideoRow, viewer: VaultViewerAccess, progress?: MemberProgress): MemberVaultVideo {
  return {
    id: video.id,
    title: video.title,
    description: video.description,
    durationSeconds: video.videoDuration,
    isFree: isFreeVaultVideo(course, video),
    access: vaultVideoAccess(course, video, viewer),
    isDone: Boolean(progress?.isCompleted),
    watchedPercent: progress?.watchedPercent ?? 0,
    resumeSeconds: progress?.lastPosition ?? 0,
    watchedSeconds: progress?.watchedSeconds ?? 0,
  }
}

function toFolderSummary(course: FolderCourse, videos: MemberVaultVideo[]): MemberVaultFolderSummary {
  return {
    id: course.id,
    slug: course.slug,
    title: course.title,
    description: course.description || null,
    thumbnailUrl: course.thumbnailUrl,
    videoCount: videos.length,
    doneCount: videos.filter((video) => video.isDone).length,
    lockedCount: videos.filter((video) => video.access === "locked").length,
    freeCount: videos.filter((video) => video.isFree).length,
    isLegacyPaidCourse: isLegacyPaidVaultCourse(course),
  }
}

/** The member's Vault home: every published folder with its video, tick and lock counts. */
export async function listMemberVaultFolders(studioId: string, clientId: string | null) {
  const [courses, viewer] = await Promise.all([
    db.vaultCourse.findMany({
      where: memberFolderWhere(studioId),
      select: folderCourseSelect,
      orderBy: [{ isFeatured: "desc" }, { createdAt: "asc" }],
    }),
    loadVaultViewerAccess(studioId, clientId),
  ])
  const videosByCourse = await loadFolderVideos(courses.map((course) => course.id), memberVideoWhere)
  const lessonIds = Array.from(videosByCourse.values()).flat().map((video) => video.id)
  const progress = await loadMemberProgress(studioId, clientId, lessonIds)

  return {
    signedIn: viewer.signedIn,
    folders: courses
      .map((course) => {
        const videos = (videosByCourse.get(course.id) || []).map((video) => toMemberVideo(course, video, viewer, progress.get(video.id)))
        return toFolderSummary(course, videos)
      })
      .filter((folder) => folder.videoCount > 0 || folder.isLegacyPaidCourse),
  }
}

/** One folder for a member, by its address (slug) or id, with every video's state. Null when not shown to members. */
export async function getMemberVaultFolder(studioId: string, clientId: string | null, slugOrId: string) {
  const course = await db.vaultCourse.findFirst({
    where: { ...memberFolderWhere(studioId), OR: [{ slug: slugOrId }, { id: slugOrId }] },
    select: folderCourseSelect,
  })
  if (!course) return null
  const [viewer, videosByCourse] = await Promise.all([
    loadVaultViewerAccess(studioId, clientId),
    loadFolderVideos([course.id], memberVideoWhere),
  ])
  const rows = videosByCourse.get(course.id) || []
  const progress = await loadMemberProgress(studioId, clientId, rows.map((video) => video.id))
  const videos = rows.map((video) => toMemberVideo(course, video, viewer, progress.get(video.id)))
  return {
    signedIn: viewer.signedIn,
    folder: toFolderSummary(course, videos),
    videos,
  }
}

async function findMemberVideo(studioId: string, videoId: string) {
  return db.vaultLesson.findFirst({
    where: { id: videoId, ...memberVideoWhere, module: { course: memberFolderWhere(studioId) } },
    select: { ...folderVideoSelect, module: { select: { course: { select: folderCourseSelect } } } },
  })
}

/** Where an email's video link should land: the video's folder, or null when it isn't shown to members. */
export async function findMemberVideoFolderSlug(studioId: string, videoId: string) {
  const video = await findMemberVideo(studioId, videoId)
  return video ? video.module.course.slug : null
}

/**
 * A playable address for one video, only for a member allowed to watch it. Uploads get a
 * short-lived signed storage link, so every player (website and apps) can stream and seek
 * without the studio's login cookie.
 */
export async function getMemberVideoPlayback(
  studioId: string,
  clientId: string,
  videoId: string
): Promise<{ status: "ok"; playback: VaultPlayback } | { status: "not_found" | "locked" | "unavailable" }> {
  const video = await findMemberVideo(studioId, videoId)
  if (!video) return { status: "not_found" }
  const viewer = await loadVaultViewerAccess(studioId, clientId)
  if (vaultVideoAccess(video.module.course, video, viewer) !== "watch") return { status: "locked" }

  const source = classifyVaultVideoUrl(video.videoUrl)
  if (!source) return { status: "unavailable" }
  if (source.kind === "youtube" || source.kind === "vimeo") {
    const embed = embedPlaybackFor(source)
    return embed ? { status: "ok", playback: embed } : { status: "unavailable" }
  }
  if (source.kind === "file") return { status: "ok", playback: { kind: "file", url: source.url, trackable: true } }
  // Only this studio's own uploads: the storage key could otherwise sign any studio's private file.
  if (!isStudioStorageObject(source, studioId)) return { status: "unavailable" }
  // The smaller Mux copy, once it is ready; otherwise the original below.
  const copy = await memberCopyPlayback(studioId, video)
  if (copy) return { status: "ok", playback: copy }
  if (source.visibility === "public") {
    const url = buildPublicStorageUrl(source.path, source.bucket)
    return url ? { status: "ok", playback: { kind: "file", url, trackable: true } } : { status: "unavailable" }
  }

  const signed = await signStorageObject(source.bucket, source.path, PLAYBACK_LINK_SECONDS)
  if (signed) return { status: "ok", playback: { kind: "file", url: signed, trackable: true } }
  // Without storage keys (local development) the original address still plays in the browser.
  if (!SUPABASE_URL) return { status: "ok", playback: { kind: "file", url: source.url, trackable: true } }
  return { status: "unavailable" }
}

async function findOrCreateWatchEnrollment(
  tx: Prisma.TransactionClient,
  course: { id: string; pricingType: string },
  clientId: string
) {
  const courseId = course.id
  // The enrollment only holds the member's progress on this folder; it never grants access.
  // Same lock key as the free-course enrolment route, so the two never both create one.
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`vault-free-enrollment:${courseId}:${clientId}`}))::text AS "lockAcquired"`
  )
  const existing = await tx.vaultEnrollment.findUnique({
    where: { courseId_clientId: { courseId, clientId } },
    select: { id: true },
  })
  if (existing) return existing.id
  // An old one-off course's checkout refuses anyone who already has an enrollment row, so
  // watching its free videos must not create one. Only buyers' progress is kept there.
  if (isLegacyPaidVaultCourse(course)) return null
  const created = await tx.vaultEnrollment.create({
    data: { courseId, clientId, status: "ACTIVE", paidAmount: 0 },
    select: { id: true },
  })
  return created.id
}

export type VaultProgressUpdate = { kind: "report"; report: VaultProgressReport } | { kind: "done"; done: boolean }

/** Saves a player report or the member's own tick on a video they're allowed to watch. */
export async function recordMemberVideoProgress(studioId: string, clientId: string, videoId: string, update: VaultProgressUpdate) {
  const video = await findMemberVideo(studioId, videoId)
  if (!video) return { status: "not_found" as const }
  const course = video.module.course
  const viewer = await loadVaultViewerAccess(studioId, clientId)
  if (vaultVideoAccess(course, video, viewer) !== "watch") return { status: "locked" as const }

  const now = new Date()

  const progress = await db.$transaction(async (tx) => {
    const enrollmentId = await findOrCreateWatchEnrollment(tx, course, clientId)
    if (!enrollmentId) return null
    const existing = await tx.vaultProgress.findUnique({
      where: { enrollmentId_lessonId: { enrollmentId, lessonId: video.id } },
      select: { watchedSeconds: true, lastPosition: true, watchedPercent: true, isCompleted: true, completedAt: true },
    })
    const next =
      update.kind === "report"
        ? mergeVaultProgress(existing, update.report, video.videoDuration, now)
        : setVaultProgressDone(existing, update.done, now)
    const saved = await tx.vaultProgress.upsert({
      where: { enrollmentId_lessonId: { enrollmentId, lessonId: video.id } },
      create: { enrollmentId, lessonId: video.id, ...next },
      update: next,
      select: { isCompleted: true, watchedPercent: true, lastPosition: true, watchedSeconds: true },
    })

    // Folder totals on the enrollment, for the old course screens and owner exports.
    const visibleVideoIds = (await tx.vaultLesson.findMany({
      where: { ...memberVideoWhere, module: { courseId: course.id } },
      select: { id: true },
    })).map((row) => row.id)
    const completed = await tx.vaultProgress.count({
      where: { enrollmentId, isCompleted: true, lessonId: { in: visibleVideoIds } },
    })
    await tx.vaultEnrollment.update({
      where: { id: enrollmentId },
      data: {
        lastAccessedAt: now,
        lessonsCompleted: completed,
        progressPercent: visibleVideoIds.length ? Math.round((completed / visibleVideoIds.length) * 100) : 0,
      },
    })
    return saved
  })

  if (!progress) return { status: "not_tracked" as const }
  return {
    status: "ok" as const,
    progress: {
      isDone: progress.isCompleted,
      watchedPercent: progress.watchedPercent,
      resumeSeconds: progress.lastPosition,
      watchedSeconds: progress.watchedSeconds,
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Owner
// ---------------------------------------------------------------------------------------------

export type OwnerVaultVideo = {
  id: string
  title: string
  description: string | null
  videoUrl: string | null
  durationSeconds: number | null
  isFree: boolean
  isVisible: boolean
  people: number
  finished: number
  averagePercent: number | null
  /** The smaller Mux copy, when "Smaller vault videos" is on: being made, ready, or failed. */
  smallerCopy: "making" | "ready" | "failed" | null
}

export type OwnerVaultFolder = {
  id: string
  slug: string
  title: string
  description: string | null
  thumbnailUrl: string | null
  isPublished: boolean
  forMembers: boolean
  isLegacyPaidCourse: boolean
  includeInSubscription: boolean
  videoCount: number
  freeCount: number
  paidCount: number
  people: number
}

async function loadWatchRows(studioId: string, lessonIds?: string[]) {
  const rows = await db.vaultProgress.findMany({
    where: {
      enrollment: { clientId: { not: null }, course: { studioId } },
      ...(lessonIds ? { lessonId: { in: lessonIds } } : {}),
    },
    select: {
      lessonId: true,
      watchedPercent: true,
      watchedSeconds: true,
      updatedAt: true,
      enrollment: { select: { clientId: true } },
      lesson: { select: { videoDuration: true } },
    },
  })
  return rows.map((row) => ({
    clientId: row.enrollment.clientId as string,
    lessonId: row.lessonId,
    // Progress saved before the watch share existed only has seconds.
    watchedPercent: row.watchedPercent || vaultWatchPercent(row.watchedSeconds, row.lesson.videoDuration),
    watchedSeconds: row.watchedSeconds,
    updatedAt: row.updatedAt,
  }))
}

function toOwnerFolder(course: FolderCourse, videos: FolderVideoRow[], peopleCount: number): OwnerVaultFolder {
  const free = videos.filter((video) => isFreeVaultVideo(course, video)).length
  return {
    id: course.id,
    slug: course.slug,
    title: course.title,
    description: course.description || null,
    thumbnailUrl: course.thumbnailUrl,
    isPublished: course.isPublished,
    forMembers: (MEMBER_FOLDER_AUDIENCES as readonly string[]).includes(course.audience),
    isLegacyPaidCourse: isLegacyPaidVaultCourse(course),
    includeInSubscription: course.includeInSubscription,
    videoCount: videos.length,
    freeCount: free,
    paidCount: videos.length - free,
    people: peopleCount,
  }
}

/** Every folder of the studio for the owner's Folders tab, newest first. */
export async function listOwnerVaultFolders(studioId: string) {
  const courses = await db.vaultCourse.findMany({
    where: { studioId },
    select: folderCourseSelect,
    orderBy: { createdAt: "desc" },
  })
  const videosByCourse = await loadFolderVideos(courses.map((course) => course.id), {})
  const watchRows = await loadWatchRows(studioId)
  const courseByLesson = new Map<string, string>()
  for (const [courseId, videos] of videosByCourse) for (const video of videos) courseByLesson.set(video.id, courseId)
  const peopleByCourse = new Map<string, Set<string>>()
  for (const row of watchRows) {
    const courseId = courseByLesson.get(row.lessonId)
    if (!courseId || (row.watchedPercent <= 0 && row.watchedSeconds <= 0)) continue
    const people = peopleByCourse.get(courseId) || new Set<string>()
    people.add(row.clientId)
    peopleByCourse.set(courseId, people)
  }
  return courses.map((course) => toOwnerFolder(course, videosByCourse.get(course.id) || [], peopleByCourse.get(course.id)?.size ?? 0))
}

/** One folder with every video (shown or hidden) and its watch numbers, for the owner. */
export async function getOwnerVaultFolder(studioId: string, folderId: string) {
  const course = await db.vaultCourse.findFirst({ where: { id: folderId, studioId }, select: folderCourseSelect })
  if (!course) return null
  const videos = (await loadFolderVideos([course.id], {})).get(course.id) || []
  const watchRows = await loadWatchRows(studioId, videos.map((video) => video.id))
  const rowsByLesson = new Map<string, typeof watchRows>()
  for (const row of watchRows) {
    const list = rowsByLesson.get(row.lessonId) || []
    list.push(row)
    rowsByLesson.set(row.lessonId, list)
  }
  const people = new Set(watchRows.filter((row) => row.watchedPercent > 0 || row.watchedSeconds > 0).map((row) => row.clientId))
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { subdomain: true } })
  const smallerCopiesOn = (await getStudioFeatures(studioId))[SMALLER_VIDEOS_SWITCH] === true
  return {
    studioSubdomain: studio?.subdomain ?? null,
    folder: toOwnerFolder(course, videos, people.size),
    videos: videos.map((video): OwnerVaultVideo => ({
      id: video.id,
      title: video.title,
      description: video.description,
      videoUrl: video.videoUrl,
      durationSeconds: video.videoDuration,
      isFree: isFreeVaultVideo(course, video),
      isVisible: video.isPublished,
      ...summarizeVaultVideoWatching(rowsByLesson.get(video.id) || []),
      smallerCopy: vaultVideoCopyLabel(video, smallerCopiesOn),
    })),
  }
}

function cleanText(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

export type VaultFolderInput = { title?: unknown; description?: unknown; thumbnailUrl?: unknown; isPublished?: unknown }

/**
 * A new folder for members. Its videos sit in one hidden module; paid videos in it are covered by
 * the studio's Vault subscription, and nothing in a folder can be bought on its own.
 */
export async function createOwnerVaultFolder(studioId: string, input: VaultFolderInput) {
  const title = cleanText(input.title, 120)
  if (!title) return { status: "invalid" as const, error: "Give the folder a name." }
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { stripeCurrency: true } })

  const base = vaultFolderSlugBase(title)
  let slug = base
  for (let counter = 2; await db.vaultCourse.findUnique({ where: { slug }, select: { id: true } }); counter++) {
    slug = `${base}-${counter}`
  }

  const course = await db.vaultCourse.create({
    data: {
      studioId,
      title,
      slug,
      description: cleanText(input.description, 2000),
      thumbnailUrl: cleanText(input.thumbnailUrl, 1000) || null,
      audience: "CLIENTS",
      pricingType: "SUBSCRIPTION",
      price: 0,
      currency: (studio?.stripeCurrency || "usd").toUpperCase(),
      accessType: "LIFETIME",
      affiliateEnabled: false,
      includeInSubscription: true,
      isPublished: input.isPublished === true,
      publishedAt: input.isPublished === true ? new Date() : null,
      modules: { create: { title: VAULT_FOLDER_MODULE_TITLE, order: 0, isPublished: true } },
    },
    select: { id: true },
  })
  return { status: "ok" as const, folderId: course.id }
}

export async function updateOwnerVaultFolder(studioId: string, folderId: string, input: VaultFolderInput) {
  const course = await db.vaultCourse.findFirst({ where: { id: folderId, studioId }, select: { id: true, isPublished: true, publishedAt: true } })
  if (!course) return { status: "not_found" as const }
  const data: Prisma.VaultCourseUpdateInput = {}
  if (input.title !== undefined) {
    const title = cleanText(input.title, 120)
    if (!title) return { status: "invalid" as const, error: "Give the folder a name." }
    data.title = title
  }
  if (input.description !== undefined) data.description = cleanText(input.description, 2000)
  if (input.thumbnailUrl !== undefined) data.thumbnailUrl = cleanText(input.thumbnailUrl, 1000) || null
  if (typeof input.isPublished === "boolean") {
    data.isPublished = input.isPublished
    if (input.isPublished && !course.publishedAt) data.publishedAt = new Date()
  }
  await db.vaultCourse.update({ where: { id: course.id }, data })
  return { status: "ok" as const }
}

/** Deletes a folder, its videos and everyone's watch history. Folders with paid purchases stay. */
export async function deleteOwnerVaultFolder(studioId: string, folderId: string) {
  const course = await db.vaultCourse.findFirst({ where: { id: folderId, studioId }, select: { id: true } })
  if (!course) return { status: "not_found" as const }
  const paid = await db.vaultEnrollment.count({
    where: { courseId: course.id, OR: [{ transactionId: { not: null } }, { paidAmount: { gt: 0 } }] },
  })
  if (paid > 0) {
    return { status: "invalid" as const, error: "People have paid for this folder, so it can't be deleted. Hide it instead." }
  }
  const copies = await db.vaultLesson.findMany({
    where: { module: { courseId: course.id }, muxAssetId: { not: null } },
    select: { muxAssetId: true },
  })
  await db.vaultCourse.delete({ where: { id: course.id } })
  for (const copy of copies) await forgetVaultVideoCopy(copy.muxAssetId)
  return { status: "ok" as const }
}

export type VaultVideoInput = {
  title?: unknown
  description?: unknown
  videoUrl?: unknown
  durationSeconds?: unknown
  isFree?: unknown
  isVisible?: unknown
}

function cleanVideoUrl(value: unknown, studioId: string) {
  const url = cleanText(value, 2000)
  const source = url ? classifyVaultVideoUrl(url) : null
  if (!source) return null
  if (source.kind === "storage" && !isStudioStorageObject(source, studioId)) return null
  return url
}

/** The module new videos go into: the folder's last one, created when an old course has none. */
async function folderModuleId(tx: Prisma.TransactionClient, courseId: string) {
  const existing = await tx.vaultModule.findFirst({ where: { courseId }, orderBy: { order: "desc" }, select: { id: true } })
  if (existing) return existing.id
  const created = await tx.vaultModule.create({
    data: { courseId, title: VAULT_FOLDER_MODULE_TITLE, order: 0, isPublished: true },
    select: { id: true },
  })
  return created.id
}

/**
 * An old free course marks every video free through the course itself. Before one of its videos
 * becomes paid, the course switches to folder pricing and its other videos keep being free.
 */
async function prepareFolderForPaidVideos(tx: Prisma.TransactionClient, course: { id: string; pricingType: string }) {
  if (course.pricingType !== "FREE") return
  await tx.vaultLesson.updateMany({ where: { module: { courseId: course.id } }, data: { isPreview: true } })
  await tx.vaultCourse.update({ where: { id: course.id }, data: { pricingType: "SUBSCRIPTION", includeInSubscription: true } })
}

export async function addOwnerVaultVideo(studioId: string, folderId: string, input: VaultVideoInput) {
  const course = await db.vaultCourse.findFirst({ where: { id: folderId, studioId }, select: { id: true, pricingType: true } })
  if (!course) return { status: "not_found" as const }
  const title = cleanText(input.title, 160)
  if (!title) return { status: "invalid" as const, error: "Give the video a title." }
  const videoUrl = cleanVideoUrl(input.videoUrl, studioId)
  if (!videoUrl) return { status: "invalid" as const, error: "Upload the video file first." }
  const isFree = input.isFree !== false

  const video = await db.$transaction(async (tx) => {
    if (!isFree) await prepareFolderForPaidVideos(tx, course)
    const moduleId = await folderModuleId(tx, course.id)
    const last = await tx.vaultLesson.findFirst({ where: { module: { courseId: course.id } }, orderBy: { order: "desc" }, select: { order: true } })
    return tx.vaultLesson.create({
      data: {
        moduleId,
        title,
        description: cleanText(input.description, 2000) || null,
        contentType: "video",
        videoUrl,
        videoDuration: normalizeVaultVideoDuration(input.durationSeconds),
        isPreview: isFree,
        isPublished: input.isVisible !== false,
        order: (last?.order ?? -1) + 1,
      },
      select: { id: true },
    })
  })
  await sendVaultVideoForCopy(studioId, video.id)
  return { status: "ok" as const, videoId: video.id }
}

async function findOwnerVideo(studioId: string, folderId: string, videoId: string) {
  return db.vaultLesson.findFirst({
    where: { id: videoId, module: { courseId: folderId, course: { studioId } } },
    select: { id: true, muxAssetId: true, module: { select: { course: { select: { id: true, pricingType: true } } } } },
  })
}

export async function updateOwnerVaultVideo(studioId: string, folderId: string, videoId: string, input: VaultVideoInput) {
  const video = await findOwnerVideo(studioId, folderId, videoId)
  if (!video) return { status: "not_found" as const }
  const data: Prisma.VaultLessonUpdateInput = {}
  if (input.title !== undefined) {
    const title = cleanText(input.title, 160)
    if (!title) return { status: "invalid" as const, error: "Give the video a title." }
    data.title = title
  }
  if (input.description !== undefined) data.description = cleanText(input.description, 2000) || null
  if (input.videoUrl !== undefined) {
    const videoUrl = cleanVideoUrl(input.videoUrl, studioId)
    if (!videoUrl) return { status: "invalid" as const, error: "That video file can't be used." }
    data.videoUrl = videoUrl
    data.videoDuration = normalizeVaultVideoDuration(input.durationSeconds)
  } else if (input.durationSeconds !== undefined) {
    // The owner's preview fills in a length the browser couldn't read at upload. Members never set it.
    const duration = normalizeVaultVideoDuration(input.durationSeconds)
    if (duration) data.videoDuration = duration
  }
  if (typeof input.isFree === "boolean") data.isPreview = input.isFree
  if (typeof input.isVisible === "boolean") data.isPublished = input.isVisible

  await db.$transaction(async (tx) => {
    if (input.isFree === false) await prepareFolderForPaidVideos(tx, video.module.course)
    await tx.vaultLesson.update({ where: { id: video.id }, data })
  })
  if (data.videoUrl) await sendVaultVideoForCopy(studioId, video.id)
  return { status: "ok" as const }
}

export async function deleteOwnerVaultVideo(studioId: string, folderId: string, videoId: string) {
  const video = await findOwnerVideo(studioId, folderId, videoId)
  if (!video) return { status: "not_found" as const }
  await db.vaultLesson.delete({ where: { id: video.id } })
  await forgetVaultVideoCopy(video.muxAssetId)
  return { status: "ok" as const }
}

/** Puts the folder's videos in the given order. Old courses' videos move into one module, as folders show them. */
export async function reorderOwnerVaultVideos(studioId: string, folderId: string, orderedIds: unknown) {
  const ids = Array.isArray(orderedIds) ? orderedIds.filter((id): id is string => typeof id === "string") : []
  const course = await db.vaultCourse.findFirst({ where: { id: folderId, studioId }, select: { id: true } })
  if (!course) return { status: "not_found" as const }
  const existing = await db.vaultLesson.findMany({ where: { module: { courseId: course.id } }, select: { id: true } })
  const existingIds = new Set(existing.map((row) => row.id))
  if (ids.length !== existingIds.size || new Set(ids).size !== ids.length || ids.some((id) => !existingIds.has(id))) {
    return { status: "invalid" as const, error: "The video list changed. Reload the page and try again." }
  }
  await db.$transaction(async (tx) => {
    const moduleId = await folderModuleId(tx, course.id)
    for (const [index, id] of ids.entries()) {
      await tx.vaultLesson.update({ where: { id }, data: { order: index, moduleId } })
    }
  })
  return { status: "ok" as const }
}

/** The owner's Watching tab: each person's numbers and each video's, across all folders. */
export async function getOwnerVaultWatching(studioId: string) {
  const [watchRows, lessons] = await Promise.all([
    loadWatchRows(studioId),
    db.vaultLesson.findMany({
      where: { module: { course: { studioId } } },
      select: { id: true, title: true, module: { select: { course: { select: { id: true, title: true } } } } },
    }),
  ])
  const lessonById = new Map(lessons.map((lesson) => [lesson.id, lesson]))
  const people = summarizeVaultWatchingByPerson(watchRows).slice(0, 500)
  const clients = await db.client.findMany({
    where: { studioId, id: { in: people.map((person) => person.clientId) } },
    select: { id: true, firstName: true, lastName: true, email: true },
  })
  const clientById = new Map(clients.map((client) => [client.id, client]))
  const rowsByClient = new Map<string, typeof watchRows>()
  for (const row of watchRows) {
    const list = rowsByClient.get(row.clientId) || []
    list.push(row)
    rowsByClient.set(row.clientId, list)
  }

  return {
    people: people.flatMap((person) => {
      const client = clientById.get(person.clientId)
      if (!client) return []
      const lastLesson = person.lastLessonId ? lessonById.get(person.lastLessonId) : null
      return [{
        clientId: client.id,
        name: `${client.firstName} ${client.lastName}`.trim() || client.email,
        email: client.email,
        started: person.started,
        finished: person.finished,
        averagePercent: person.averagePercent,
        lastVideoTitle: lastLesson?.title ?? null,
        lastWatchedAt: person.lastWatchedAt?.toISOString() ?? null,
        videos: (rowsByClient.get(person.clientId) || [])
          .filter((row) => row.watchedPercent > 0 || row.watchedSeconds > 0)
          .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
          .map((row) => ({
            videoId: row.lessonId,
            title: lessonById.get(row.lessonId)?.title ?? "Deleted video",
            folderTitle: lessonById.get(row.lessonId)?.module.course.title ?? null,
            watchedPercent: row.watchedPercent,
            watchedAt: row.updatedAt.toISOString(),
          })),
      }]
    }),
  }
}

/** Every video the owner can link to from a marketing email, grouped by folder. Members-only folders. */
export async function listVaultVideosForEmail(studioId: string) {
  const courses = await db.vaultCourse.findMany({
    where: memberFolderWhere(studioId),
    select: folderCourseSelect,
    orderBy: { createdAt: "asc" },
  })
  const videosByCourse = await loadFolderVideos(courses.map((course) => course.id), memberVideoWhere)
  return courses
    .map((course) => ({
      id: course.id,
      title: course.title,
      thumbnailUrl: course.thumbnailUrl,
      videos: (videosByCourse.get(course.id) || []).map((video) => ({
        id: video.id,
        title: video.title,
        durationSeconds: video.videoDuration,
        isFree: isFreeVaultVideo(course, video),
      })),
    }))
    .filter((folder) => folder.videos.length > 0)
}

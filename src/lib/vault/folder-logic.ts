// Vault video folders (26 Oct 2026): the rules behind "folders of videos" on top of the
// original course models. A folder is a VaultCourse, its videos are the VaultLessons of its
// modules (shown as one list), and a member's ticks and watch share live on VaultProgress.
// No database access here, so the rules can be checked on their own.

import { PRIVATE_STORAGE_BUCKET, PUBLIC_STORAGE_BUCKET, parseManagedStorageUrl } from "../storage"

/** A video counts as watched to the end, and ticks itself, at this share. */
export const VAULT_WATCHED_TO_END_PERCENT = 90
/** Players report progress this often while a video plays (and on pause and at the end). */
export const VAULT_PROGRESS_REPORT_SECONDS = 10
/** Longest video length accepted from a player report (6 hours). */
export const VAULT_MAX_VIDEO_SECONDS = 6 * 60 * 60
/** The single module new folders keep their videos in. Members and owners never see it. */
export const VAULT_FOLDER_MODULE_TITLE = "Videos"

type PricedCourse = { pricingType: string }

/**
 * Old one-off paid courses keep their original course page and checkout. Every other course
 * (free, subscription or bundle) is shown as a folder of videos.
 */
export function isLegacyPaidVaultCourse(course: PricedCourse) {
  return course.pricingType === "ONE_TIME"
}

/**
 * Free videos need an account at the studio but no Vault subscription. The owner marks a video
 * Free with the lesson's original "free preview" flag; every video of an old free course is free.
 */
export function isFreeVaultVideo(course: PricedCourse, lesson: { isPreview: boolean }) {
  return course.pricingType === "FREE" || lesson.isPreview
}

export type VaultViewerAccess = {
  signedIn: boolean
  /** Audiences of the member's current Vault subscription plans. */
  subscribedAudiences: ReadonlySet<string>
  /** Old one-off courses the member has a verified payment for. */
  paidCourseIds: ReadonlySet<string>
}

export const SIGNED_OUT_VAULT_VIEWER: VaultViewerAccess = {
  signedIn: false,
  subscribedAudiences: new Set(),
  paidCourseIds: new Set(),
}

/** "watch": plays. "login": free, but the visitor must log in first. "locked": needs the Vault subscription. */
export type VaultVideoAccess = "watch" | "login" | "locked"

export function vaultVideoAccess(
  course: PricedCourse & { id: string; audience: string; includeInSubscription: boolean },
  lesson: { isPreview: boolean },
  viewer: VaultViewerAccess
): VaultVideoAccess {
  const free = isFreeVaultVideo(course, lesson)
  if (!viewer.signedIn) return free ? "login" : "locked"
  if (free) return "watch"
  if (viewer.paidCourseIds.has(course.id)) return "watch"
  if (course.includeInSubscription && hasMatchingSubscription(course.audience, viewer.subscribedAudiences)) {
    return "watch"
  }
  return "locked"
}

function hasMatchingSubscription(courseAudience: string, subscribedAudiences: ReadonlySet<string>) {
  if (subscribedAudiences.size === 0) return false
  if (courseAudience === "ALL") return true
  return subscribedAudiences.has(courseAudience) || subscribedAudiences.has("ALL")
}

function toWholeSeconds(value: unknown) {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
  if (!Number.isFinite(number) || number < 0) return null
  return Math.round(number)
}

/** A video length from a player or the owner's browser, in whole seconds, or null when unusable. */
export function normalizeVaultVideoDuration(value: unknown) {
  const seconds = toWholeSeconds(value)
  if (seconds == null || seconds < 1 || seconds > VAULT_MAX_VIDEO_SECONDS) return null
  return seconds
}

/** Share of the video reached, 0-100. The last second counts as the end. */
export function vaultWatchPercent(furthestSeconds: number, durationSeconds: number | null | undefined) {
  if (!durationSeconds || durationSeconds <= 0) return 0
  if (furthestSeconds >= durationSeconds - 1) return 100
  return Math.max(0, Math.min(100, Math.floor((furthestSeconds / durationSeconds) * 100)))
}

export type VaultProgressRecord = {
  watchedSeconds: number
  lastPosition: number
  watchedPercent: number
  isCompleted: boolean
  completedAt: Date | null
}

export type VaultProgressReport = {
  /** Where the player is now, in seconds. */
  position: unknown
  /** Furthest point reached by normal playback in this viewing, in seconds. */
  furthest: unknown
  /** Length the player reported, used only when the video's length isn't known yet. */
  duration?: unknown
}

/**
 * Folds one player report into a member's progress on a video. The watch share only grows. The
 * video ticks itself when this viewing reaches the end share, so a member who un-ticks a video
 * keeps it un-ticked until they watch it through again. A finished video resumes from the start.
 */
export function mergeVaultProgress(
  existing: VaultProgressRecord | null,
  report: VaultProgressReport,
  knownDurationSeconds: number | null,
  now: Date
): VaultProgressRecord {
  const duration = knownDurationSeconds ?? normalizeVaultVideoDuration(report.duration)
  const cap = duration ?? VAULT_MAX_VIDEO_SECONDS
  const furthest = Math.min(toWholeSeconds(report.furthest) ?? 0, cap)
  const position = Math.min(toWholeSeconds(report.position) ?? 0, cap)

  const previous = existing ?? { watchedSeconds: 0, lastPosition: 0, watchedPercent: 0, isCompleted: false, completedAt: null }
  const watchedSeconds = Math.max(previous.watchedSeconds, furthest)
  const watchedPercent = Math.max(previous.watchedPercent, vaultWatchPercent(watchedSeconds, duration))
  const reachedEndThisTime = vaultWatchPercent(furthest, duration) >= VAULT_WATCHED_TO_END_PERCENT
  const nearEnd = duration != null && position >= duration - 5
  const isCompleted = previous.isCompleted || reachedEndThisTime

  return {
    watchedSeconds,
    lastPosition: nearEnd ? 0 : position,
    watchedPercent,
    isCompleted,
    completedAt: isCompleted ? previous.completedAt ?? now : null,
  }
}

/** A member's own tick or un-tick. Their watch share is kept either way. */
export function setVaultProgressDone(existing: VaultProgressRecord | null, done: boolean, now: Date): VaultProgressRecord {
  const previous = existing ?? { watchedSeconds: 0, lastPosition: 0, watchedPercent: 0, isCompleted: false, completedAt: null }
  return {
    ...previous,
    isCompleted: done,
    completedAt: done ? previous.completedAt ?? now : null,
  }
}

export type VaultVideoSource =
  | { kind: "storage"; bucket: string; path: string; visibility: "public" | "private"; url: string }
  | { kind: "youtube"; videoId: string }
  | { kind: "vimeo"; videoId: string }
  | { kind: "file"; url: string }

const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/

/** What kind of address a video lives at: an upload in studio storage, YouTube, Vimeo or a plain file link. */
export function classifyVaultVideoUrl(raw: string | null | undefined): VaultVideoSource | null {
  const value = typeof raw === "string" ? raw.trim() : ""
  if (!value) return null

  const managed = parseManagedStorageUrl(value)
  if (managed) {
    return {
      kind: "storage",
      bucket: managed.bucket,
      path: managed.path,
      visibility: managed.kind === "protected" ? "private" : "public",
      url: value,
    }
  }

  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null

  const host = parsed.hostname.replace(/^www\.|^m\./, "")
  if (host === "youtu.be") {
    const id = parsed.pathname.slice(1).split("/")[0]
    return YOUTUBE_ID.test(id) ? { kind: "youtube", videoId: id } : null
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const fromQuery = parsed.searchParams.get("v")
    const fromPath = parsed.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/)?.[1]
    const id = fromQuery || fromPath || ""
    return YOUTUBE_ID.test(id) ? { kind: "youtube", videoId: id } : null
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = parsed.pathname.match(/(\d{5,})/)?.[1]
    return id ? { kind: "vimeo", videoId: id } : null
  }
  return { kind: "file", url: parsed.toString() }
}

/**
 * An upload that belongs to this studio: in the app's own buckets and under the studio's folder,
 * the same rule /api/media and the upload signer use. Anything else is never signed or saved.
 */
export function isStudioStorageObject(source: { bucket: string; path: string; visibility: "public" | "private" }, studioId: string) {
  const expectedBucket = source.visibility === "private" ? PRIVATE_STORAGE_BUCKET : PUBLIC_STORAGE_BUCKET
  if (!studioId || source.bucket !== expectedBucket) return false
  if (source.path.includes("..") || source.path.includes("//")) return false
  return source.path.startsWith(`studio/${studioId}/`)
}

export type VaultPlayback =
  | { kind: "file"; url: string; trackable: true }
  | { kind: "embed"; url: string; trackable: false }

/** Embedded players (YouTube, Vimeo) can't report how much was watched; uploads and file links can. */
export function embedPlaybackFor(source: VaultVideoSource): VaultPlayback | null {
  if (source.kind === "youtube") {
    return { kind: "embed", url: `https://www.youtube-nocookie.com/embed/${source.videoId}?rel=0&playsinline=1`, trackable: false }
  }
  if (source.kind === "vimeo") {
    return { kind: "embed", url: `https://player.vimeo.com/video/${source.videoId}`, trackable: false }
  }
  return null
}

export type VaultWatchRow = {
  clientId: string
  lessonId: string
  watchedPercent: number
  watchedSeconds: number
  updatedAt: Date
}

/** "Started" a video: any real playback recorded. "Watched to the end": the end share reached. */
export function isStartedVaultWatch(row: Pick<VaultWatchRow, "watchedPercent" | "watchedSeconds">) {
  return row.watchedPercent > 0 || row.watchedSeconds > 0
}

export function isFinishedVaultWatch(row: Pick<VaultWatchRow, "watchedPercent">) {
  return row.watchedPercent >= VAULT_WATCHED_TO_END_PERCENT
}

export type VaultVideoWatchSummary = {
  people: number
  finished: number
  averagePercent: number | null
}

/** One video's numbers for the owner: people who started it, finished it, and the average share watched. */
export function summarizeVaultVideoWatching(rows: ReadonlyArray<Pick<VaultWatchRow, "watchedPercent" | "watchedSeconds">>): VaultVideoWatchSummary {
  const started = rows.filter(isStartedVaultWatch)
  if (started.length === 0) return { people: 0, finished: 0, averagePercent: null }
  const total = started.reduce((sum, row) => sum + row.watchedPercent, 0)
  return {
    people: started.length,
    finished: started.filter(isFinishedVaultWatch).length,
    averagePercent: Math.round(total / started.length),
  }
}

export type VaultPersonWatchSummary = {
  clientId: string
  started: number
  finished: number
  averagePercent: number
  lastLessonId: string | null
  lastWatchedAt: Date | null
}

/** Each person's numbers for the owner's Watching view, most recent watchers first. */
export function summarizeVaultWatchingByPerson(rows: ReadonlyArray<VaultWatchRow>): VaultPersonWatchSummary[] {
  const byClient = new Map<string, VaultWatchRow[]>()
  for (const row of rows) {
    if (!isStartedVaultWatch(row)) continue
    const list = byClient.get(row.clientId) || []
    list.push(row)
    byClient.set(row.clientId, list)
  }
  return Array.from(byClient.entries())
    .map(([clientId, list]) => {
      const latest = list.reduce((best, row) => (row.updatedAt > best.updatedAt ? row : best), list[0])
      return {
        clientId,
        started: list.length,
        finished: list.filter(isFinishedVaultWatch).length,
        averagePercent: Math.round(list.reduce((sum, row) => sum + row.watchedPercent, 0) / list.length),
        lastLessonId: latest.lessonId,
        lastWatchedAt: latest.updatedAt,
      }
    })
    .sort((left, right) => (right.lastWatchedAt?.getTime() ?? 0) - (left.lastWatchedAt?.getTime() ?? 0))
}

/** Lowercase, hyphenated address part for a new folder, from its title. */
export function vaultFolderSlugBase(title: string) {
  const base = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 60)
  return base || "folder"
}

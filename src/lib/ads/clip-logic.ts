// Ads, first step (29 Nov 2026): the pure rules for the clip library. No database, storage or
// network here, so the regression test (scripts/tests/ads-content-library-logic.ts) can load it.
import { z } from "zod"

export const ADS_SWITCH = "ads.contentLibrary"

/** Where a studio's raw ad clips live in private storage, under its own studio/<id>/ prefix. */
export const ADS_CLIP_FOLDER = "ads/clips"

// The library is sent to the page in one answer, so its size is kept well inside the 4.5 MB a
// server answer may be: 300 clips, a small still each, and the first part of each transcript.
export const MAX_CLIPS_PER_STUDIO = 300
/** Raw clips are short takes, not whole classes. */
export const MAX_CLIP_SECONDS = 10 * 60
export const MAX_SAMPLE_FRAMES = 8
/** Each still is a small JPEG the browser made (about 512px on the long side). */
export const MAX_FRAME_BASE64_CHARS = 220_000
export const MAX_POSTER_CHARS = 40_000
/** How much of a clip's words the library shows. The planner always reads the timed lines in full. */
export const LIBRARY_TRANSCRIPT_CHARS = 1_200
export const MAX_TITLE_LENGTH = 120
/** A tagging claim older than this was abandoned (the request died) and may be taken again. */
export const TAG_CLAIM_STALE_MS = 3 * 60 * 1000

export type AdClipStatus = "WAITING" | "TAGGING" | "READY" | "FAILED"
export type AdTranscriptStatus = "NONE" | "PENDING" | "READY" | "UNAVAILABLE"

export type TranscriptCue = { start: number; end: number; text: string }
export type SampleFrame = { atSeconds: number; base64: string }

const SHOT_TYPES = [
  "talking_head",
  "class_in_action",
  "instructor_demo",
  "studio_tour",
  "equipment_close_up",
  "testimonial",
  "behind_the_scenes",
  "other",
] as const

export const SHOT_TYPE_LABELS: Record<(typeof SHOT_TYPES)[number], string> = {
  talking_head: "Talking to camera",
  class_in_action: "Class in action",
  instructor_demo: "Instructor showing a move",
  studio_tour: "Around the studio",
  equipment_close_up: "Equipment close-up",
  testimonial: "Member's story",
  behind_the_scenes: "Behind the scenes",
  other: "Other",
}

const SEGMENT_USES = ["hook", "build", "proof", "offer", "cta", "b_roll"] as const

export const SEGMENT_USE_LABELS: Record<(typeof SEGMENT_USES)[number], string> = {
  hook: "Opening",
  build: "Middle",
  proof: "Proof",
  offer: "Offer",
  cta: "Ending",
  b_roll: "Background shots",
}

/** What the tagger writes for one clip. Kept flat and small: the planner reads hundreds of these. */
export const ClipTagsSchema = z.object({
  summary: z.string(),
  shotType: z.enum(SHOT_TYPES),
  setting: z.string(),
  people: z.enum(["none", "one", "few", "group"]),
  hasSpeech: z.boolean(),
  energy: z.enum(["calm", "steady", "high"]),
  usable: z.boolean(),
  qualityNote: z.string(),
  bestFor: z.array(z.enum(SEGMENT_USES)),
  moments: z.array(
    z.object({
      startSeconds: z.number(),
      endSeconds: z.number(),
      what: z.string(),
      why: z.string(),
      hookStrength: z.enum(["low", "medium", "high"]),
    })
  ),
  keywords: z.array(z.string()),
})

export type ClipTags = z.infer<typeof ClipTagsSchema>

function round1(value: number) {
  return Math.round(value * 10) / 10
}

function clip(text: string, max: number) {
  const trimmed = text.replace(/\s+/g, " ").trim()
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed
}

/**
 * The tagger's reply, made safe to store: moments are kept inside the clip, the lists are
 * capped and the free text is trimmed. Moments that make no sense are dropped, not guessed at.
 */
export function cleanClipTags(tags: ClipTags, durationSeconds: number | null): ClipTags {
  const limit = durationSeconds && durationSeconds > 0 ? durationSeconds : null
  const moments = tags.moments
    .map((moment) => {
      const start = Math.max(0, moment.startSeconds)
      const end = limit === null ? moment.endSeconds : Math.min(limit, moment.endSeconds)
      return { ...moment, startSeconds: round1(start), endSeconds: round1(end), what: clip(moment.what, 160), why: clip(moment.why, 200) }
    })
    .filter((moment) => Number.isFinite(moment.startSeconds) && Number.isFinite(moment.endSeconds) && moment.endSeconds - moment.startSeconds >= 0.5)
    .slice(0, 8)
  return {
    ...tags,
    summary: clip(tags.summary, 240),
    setting: clip(tags.setting, 120),
    qualityNote: clip(tags.qualityNote, 200),
    bestFor: [...new Set(tags.bestFor)],
    moments,
    keywords: [...new Set(tags.keywords.map((word) => clip(word, 40).toLowerCase()).filter(Boolean))].slice(0, 12),
  }
}

function vttSeconds(stamp: string) {
  const parts = stamp.trim().split(":")
  if (parts.length < 2 || parts.length > 3) return null
  const numbers = parts.map((part) => Number(part.replace(",", ".")))
  if (numbers.some((value) => !Number.isFinite(value))) return null
  return parts.length === 3 ? numbers[0] * 3600 + numbers[1] * 60 + numbers[2] : numbers[0] * 60 + numbers[1]
}

/** Reads a WebVTT captions file into timed lines. Unreadable blocks are skipped. */
export function parseVtt(text: string): TranscriptCue[] {
  const cues: TranscriptCue[] = []
  for (const block of text.replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean)
    const timing = lines.findIndex((line) => line.includes("-->"))
    if (timing === -1) continue
    const [from, to] = lines[timing].split("-->")
    const start = vttSeconds(from)
    const end = vttSeconds((to ?? "").trim().split(/\s+/)[0] ?? "")
    const words = lines.slice(timing + 1).join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
    if (start === null || end === null || end <= start || !words) continue
    cues.push({ start: round1(start), end: round1(end), text: words })
  }
  return cues
}

export function cuesToTranscript(cues: readonly TranscriptCue[]) {
  return cues.map((cue) => cue.text).join(" ").replace(/\s+/g, " ").trim()
}

/** Timed lines as the tagger and planner read them: "[0.0-3.2] Welcome to the studio". */
export function cuesToTimedLines(cues: readonly TranscriptCue[], maxChars = 4_000) {
  let out = ""
  for (const cue of cues) {
    const line = `[${cue.start.toFixed(1)}-${cue.end.toFixed(1)}] ${cue.text}\n`
    if (out.length + line.length > maxChars) return `${out}[the rest is left out]\n`
    out += line
  }
  return out
}

export function readStoredCues(value: unknown): TranscriptCue[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return []
    const { start, end, text } = entry as Record<string, unknown>
    return typeof start === "number" && typeof end === "number" && typeof text === "string" ? [{ start, end, text }] : []
  })
}

const JPEG_DATA_URL = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/

/** The stills the browser sent with a new clip: JPEG data URLs only, a few, each small. */
export function readSampleFrames(input: unknown, durationSeconds: number | null): SampleFrame[] {
  if (!Array.isArray(input)) return []
  const frames: SampleFrame[] = []
  for (const entry of input.slice(0, MAX_SAMPLE_FRAMES)) {
    if (!entry || typeof entry !== "object") continue
    const { atSeconds, dataUrl } = entry as Record<string, unknown>
    if (typeof atSeconds !== "number" || !Number.isFinite(atSeconds) || atSeconds < 0) continue
    if (durationSeconds && atSeconds > durationSeconds + 1) continue
    if (typeof dataUrl !== "string") continue
    const match = JPEG_DATA_URL.exec(dataUrl)
    if (!match || match[1].length > MAX_FRAME_BASE64_CHARS) continue
    frames.push({ atSeconds: round1(atSeconds), base64: match[1] })
  }
  return frames.sort((a, b) => a.atSeconds - b.atSeconds)
}

export function readStoredFrames(value: unknown): SampleFrame[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return []
    const { atSeconds, base64 } = entry as Record<string, unknown>
    return typeof atSeconds === "number" && typeof base64 === "string" ? [{ atSeconds, base64 }] : []
  })
}

export function readPoster(input: unknown): string | null {
  if (typeof input !== "string" || input.length > MAX_POSTER_CHARS) return null
  return JPEG_DATA_URL.test(input) ? input : null
}

/** A clip's title from its file name: "IMG_2041 studio-tour.MOV" becomes "IMG 2041 studio tour". */
export function titleFromFileName(fileName: string) {
  const base = fileName.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim()
  return (base || "Clip").slice(0, MAX_TITLE_LENGTH)
}

export type ClipProgress = { status: AdClipStatus; transcriptStatus: AdTranscriptStatus; statusReason: string | null }

/** Plain words for where a clip has got to. */
export function clipStatusLabel(clip: ClipProgress) {
  if (clip.status === "READY") return "Ready"
  if (clip.status === "FAILED") return "Needs a look"
  if (clip.status === "TAGGING") return "Tagging"
  return clip.transcriptStatus === "PENDING" ? "Reading the words" : "Waiting to be tagged"
}

/** May this clip be tagged now? The words must have arrived (or be known not to be coming). */
export function clipCanBeTagged(clip: { status: AdClipStatus; transcriptStatus: AdTranscriptStatus; tagClaimedAt: Date | null }, now = new Date()) {
  if (clip.status === "READY") return false
  if (clip.transcriptStatus === "PENDING") return false
  if (clip.status === "TAGGING") return !clip.tagClaimedAt || now.getTime() - clip.tagClaimedAt.getTime() > TAG_CLAIM_STALE_MS
  return true
}

export type IndexClip = {
  id: string
  title: string
  durationSeconds: number | null
  tags: ClipTags
  cues: TranscriptCue[]
}

/**
 * The clip index the planner reads. Clips get short names (c1, c2, ...) so the plan can't
 * mistype a long id; `aliases` maps them back.
 */
export function buildClipIndex(clips: readonly IndexClip[]) {
  const aliases = new Map<string, IndexClip>()
  const lines: string[] = []
  clips.forEach((entry, position) => {
    const alias = `c${position + 1}`
    aliases.set(alias, entry)
    const tags = entry.tags
    lines.push(
      [
        `## ${alias}: ${entry.title}`,
        `length: ${entry.durationSeconds ? `${entry.durationSeconds.toFixed(1)}s` : "unknown"} | shot: ${tags.shotType} | people: ${tags.people} | energy: ${tags.energy} | speech: ${tags.hasSpeech ? "yes" : "no"}`,
        `what: ${tags.summary}`,
        `good for: ${tags.bestFor.join(", ") || "nothing in particular"}`,
        ...(tags.moments.length
          ? ["moments:", ...tags.moments.map((moment) => `- ${moment.startSeconds}-${moment.endSeconds}s (${moment.hookStrength} hook): ${moment.what}. ${moment.why}`)]
          : []),
        ...(entry.cues.length ? ["words:", cuesToTimedLines(entry.cues, 1_500).trimEnd()] : []),
      ].join("\n")
    )
  })
  return { text: lines.join("\n\n"), aliases }
}

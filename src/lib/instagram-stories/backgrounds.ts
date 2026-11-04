import { contrastRatio, mixColors, parseHexColor, relativeLuminance } from "./design"
import { StoryInputError } from "./logic"

// Story backgrounds: a story can sit on the studio's own photo (a picture of the studio, say)
// instead of the plain design colour. The owner keeps a small library of photos, picks the one the
// rules use (or lets them take turns), and can pick any of them, or plain, for a story they post
// themselves. Everything here is plain logic, so the regression test runs it without a database.

export const STORY_BACKGROUND_MODES = ["PLAIN", "PHOTO"] as const
export type StoryBackgroundMode = (typeof STORY_BACKGROUND_MODES)[number]

export const STORY_PHOTO_OVERLAYS = ["DARK", "LIGHT"] as const
export type StoryPhotoOverlay = (typeof STORY_PHOTO_OVERLAYS)[number]

export const STORY_BACKGROUND_LIMITS = {
  /** Photos a studio can keep for stories. */
  maxPhotos: 6,
  /** What the browser sends after shrinking the photo (Vercel takes about 4.5 MB a request). */
  maxUploadBytes: 4 * 1024 * 1024,
  /** A photo smaller than this on its short side would look blurry on a full-screen story. */
  minShortSide: 540,
  /** Photos are kept just big enough to cover a 1080 x 1920 story. */
  storedCover: { width: 1080, height: 1920 },
} as const

export const STORY_PHOTO_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp"] as const

/**
 * What the file must really be once opened, whatever type the browser said it was. Anything else
 * (SVG, GIF, TIFF, HEIF and so on) is refused, so only plain photos are ever decoded and kept.
 */
export const STORY_PHOTO_FORMATS = ["jpeg", "png", "webp"] as const

export function isAllowedStoryPhotoFormat(format: string | null | undefined) {
  return STORY_PHOTO_FORMATS.some((value) => value === format)
}

/** Every story photo lives in its own folder per studio, apart from the studio's other uploads. */
export const STORY_BACKGROUND_FOLDER = "instagram-story-backgrounds"

export function storyBackgroundStoragePrefix(studioId: string) {
  return `studio/${studioId}/${STORY_BACKGROUND_FOLDER}/`
}

export type StoryBackgroundSettings = {
  mode: StoryBackgroundMode
  defaultPhotoId: string | null
  rotate: boolean
  overlay: StoryPhotoOverlay
}

export const STORY_BACKGROUND_DEFAULTS: StoryBackgroundSettings = { mode: "PLAIN", defaultPhotoId: null, rotate: false, overlay: "DARK" }

export type StoryBackgroundPhoto = { id: string; url: string; width: number; height: number }

/** What a saved story records about its background. Stories saved before photos have none (= plain). */
export type StoryBackground = { kind: "PLAIN" } | { kind: "PHOTO"; photoId: string; url: string; overlay: StoryPhotoOverlay }

/**
 * What the owner picks for one story they post themselves: their usual background, plain, or one
 * photo by id.
 */
export type StoryBackgroundChoice = "DEFAULT" | "PLAIN" | { photoId: string }

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export function parseStoryBackgroundChoice(raw: unknown): StoryBackgroundChoice {
  if (raw === undefined || raw === null || raw === "" || raw === "DEFAULT") return "DEFAULT"
  if (raw === "PLAIN") return "PLAIN"
  if (typeof raw === "string" && ID_PATTERN.test(raw)) return { photoId: raw }
  throw new StoryInputError("Choose a background for the story.")
}

export function parseStoryBackgroundSettingsInput(raw: unknown, photoIds: string[]): StoryBackgroundSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new StoryInputError("Send the background settings.")
  const input = raw as Record<string, unknown>
  const mode = STORY_BACKGROUND_MODES.find((value) => value === input.mode)
  if (!mode) throw new StoryInputError("Choose a background.")
  const overlay = STORY_PHOTO_OVERLAYS.find((value) => value === input.overlay) ?? STORY_BACKGROUND_DEFAULTS.overlay
  const defaultPhotoId = typeof input.defaultPhotoId === "string" && input.defaultPhotoId ? input.defaultPhotoId : null
  if (defaultPhotoId && !photoIds.includes(defaultPhotoId)) throw new StoryInputError("That photo is no longer in your story photos.")
  if (mode === "PHOTO" && photoIds.length === 0) throw new StoryInputError("Add a photo first.")
  return { mode, defaultPhotoId, rotate: input.rotate === true, overlay }
}

/** The photo the rules use when they don't take turns: the chosen one, else the first. */
export function defaultStoryPhoto(settings: StoryBackgroundSettings, photos: StoryBackgroundPhoto[]) {
  return photos.find((photo) => photo.id === settings.defaultPhotoId) ?? photos[0] ?? null
}

/**
 * The background for a new story. `rotationCursor` counts the stories that have taken a turn so far;
 * with "take turns" on, the usual background is the next photo in the library. A chosen photo that
 * has since been removed falls back to plain, never to an error.
 */
export function pickStoryBackground(params: {
  settings: StoryBackgroundSettings
  photos: StoryBackgroundPhoto[]
  choice: StoryBackgroundChoice
  rotationCursor: number
}): { background: StoryBackground; tookTurn: boolean } {
  const { settings, photos, choice } = params
  const photoBackground = (photo: StoryBackgroundPhoto): StoryBackground => ({ kind: "PHOTO", photoId: photo.id, url: photo.url, overlay: settings.overlay })
  if (choice === "PLAIN") return { background: { kind: "PLAIN" }, tookTurn: false }
  if (typeof choice === "object") {
    const photo = photos.find((item) => item.id === choice.photoId)
    return { background: photo ? photoBackground(photo) : { kind: "PLAIN" }, tookTurn: false }
  }
  if (settings.mode !== "PHOTO" || photos.length === 0) return { background: { kind: "PLAIN" }, tookTurn: false }
  if (settings.rotate && photos.length > 1) {
    const index = ((Math.trunc(params.rotationCursor) % photos.length) + photos.length) % photos.length
    return { background: photoBackground(photos[index]), tookTurn: true }
  }
  const photo = defaultStoryPhoto(settings, photos)
  return photo ? { background: photoBackground(photo), tookTurn: false } : { background: { kind: "PLAIN" }, tookTurn: false }
}

/** A saved story's background, also for stories saved before backgrounds existed. */
export function storyDesignBackground(design: { background?: unknown } | null | undefined): StoryBackground {
  const raw = design?.background as Partial<{ kind: string; photoId: string; url: string; overlay: string }> | undefined
  if (raw?.kind === "PHOTO" && typeof raw.url === "string" && typeof raw.photoId === "string") {
    return { kind: "PHOTO", photoId: raw.photoId, url: raw.url, overlay: raw.overlay === "LIGHT" ? "LIGHT" : "DARK" }
  }
  return { kind: "PLAIN" }
}

/**
 * Only our own storage, and only a studio's story photo folder, is ever fetched to draw a story.
 * Anything else (another site, another folder, a trick path) is refused and the story is drawn plain.
 */
export function isAllowedStoryPhotoUrl(rawUrl: string, storage: { supabaseUrl: string | null | undefined; bucket: string }) {
  if (!storage.supabaseUrl || typeof rawUrl !== "string") return false
  let url: URL
  let base: URL
  try {
    url = new URL(rawUrl)
    base = new URL(storage.supabaseUrl)
  } catch {
    return false
  }
  if (url.origin !== base.origin || url.username || url.password || url.search || url.hash) return false
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return false
  const prefix = `/storage/v1/object/public/${encodeURIComponent(storage.bucket)}/studio/`
  // A storage address set with a trailing slash makes our own photo addresses start "//storage".
  const pathname = url.pathname.replace(/^\/{2,}/, "/")
  if (!pathname.startsWith(prefix)) return false
  const rest = pathname.slice(prefix.length).split("/")
  if (rest.length !== 3) return false
  const [studioId, folder, file] = rest.map((part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return ""
    }
  })
  return ID_PATTERN.test(studioId) && folder === STORY_BACKGROUND_FOLDER && /^[A-Za-z0-9._-]{1,120}$/.test(file) && !file.startsWith(".")
}

/** The wash over the photo is never lighter than this (it gives every photo the same calm look)... */
export const MIN_PHOTO_OVERLAY = 0.38
/** ...and never heavier than this (the photo should still show). */
export const MAX_PHOTO_OVERLAY = 0.86
/** Story text needs at least this contrast against the washed photo, over nearly all of it... */
export const PHOTO_TEXT_CONTRAST = 4.5
/** ...and at least this (the large-text minimum) even on the single hardest part of the photo. */
export const PHOTO_TEXT_FLOOR_CONTRAST = 3
/** The softer lines (the top line, the location, "or go to") are large too: this much, over nearly all of it. */
export const PHOTO_MUTED_CONTRAST = 3

/**
 * How strong the wash over the photo must be for the text to read. `samples` are the average
 * colours of small squares of the photo where the text sits. The brightest tenth (or darkest, for
 * a light wash) decides, so one bright window doesn't darken the whole story, but even the very
 * brightest square keeps the large-text minimum. `muted` is the softer text colour, when there is one.
 */
export function storyPhotoOverlayAlpha(samples: string[], wash: string, text: string, muted?: string) {
  const valid = samples.filter((sample) => parseHexColor(sample))
  if (valid.length === 0) return MAX_PHOTO_OVERLAY
  const lightText = relativeLuminance(text) > relativeLuminance(wash)
  // The squares that are hardest to read on: the brightest under light text, the darkest under dark text.
  const ordered = valid.slice().sort((a, b) => (lightText ? relativeLuminance(b) - relativeLuminance(a) : relativeLuminance(a) - relativeLuminance(b)))
  const typical = ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * 0.1))]
  const hardest = ordered[0]
  const mutedColor = muted && parseHexColor(muted) ? muted : null
  const reads = (alpha: number) =>
    contrastRatio(mixColors(typical, wash, alpha), text) >= PHOTO_TEXT_CONTRAST &&
    contrastRatio(mixColors(hardest, wash, alpha), text) >= PHOTO_TEXT_FLOOR_CONTRAST &&
    (!mutedColor || contrastRatio(mixColors(typical, wash, alpha), mutedColor) >= PHOTO_MUTED_CONTRAST)
  for (let step = 0; MIN_PHOTO_OVERLAY + step * 0.02 < MAX_PHOTO_OVERLAY; step += 1) {
    const alpha = Math.round((MIN_PHOTO_OVERLAY + step * 0.02) * 100) / 100
    if (reads(alpha)) return alpha
  }
  return MAX_PHOTO_OVERLAY
}

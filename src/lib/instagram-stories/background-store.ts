import { randomBytes } from "node:crypto"
import sharp, { type OutputInfo } from "sharp"
import { db } from "@/lib/db"
import { buildPublicStorageUrl, PUBLIC_STORAGE_BUCKET } from "@/lib/storage"
import { encodeStoragePath } from "@/lib/upload-scope"
import {
  STORY_BACKGROUND_DEFAULTS,
  STORY_BACKGROUND_LIMITS,
  STORY_BACKGROUND_MODES,
  STORY_PHOTO_OVERLAYS,
  STORY_PHOTO_UPLOAD_TYPES,
  isAllowedStoryPhotoFormat,
  pickStoryBackground,
  storyBackgroundStoragePrefix,
  type StoryBackground,
  type StoryBackgroundChoice,
  type StoryBackgroundPhoto,
  type StoryBackgroundSettings,
} from "./backgrounds"
import { StoryInputError } from "./logic"
import { isMissingStorySchema } from "./store"

// The studio's story photos and background settings (prisma/sql/add_instagram_story_backgrounds.sql).
// Until that SQL has run every read here answers "not ready" and stories stay on the plain
// background, so nothing else about stories depends on it.

export class StoryBackgroundSchemaPendingError extends StoryInputError {
  constructor() {
    super("The database update for story photos has not been applied yet, so photos can't be saved.", 409)
  }
}

export type StoryBackgroundSetup = {
  ready: boolean
  settings: StoryBackgroundSettings
  photos: (StoryBackgroundPhoto & { createdAt: string })[]
  rotationCursor: number
}

const NOT_READY: StoryBackgroundSetup = { ready: false, settings: { ...STORY_BACKGROUND_DEFAULTS }, photos: [], rotationCursor: 0 }

export async function loadStoryBackgroundSetup(studioId: string): Promise<StoryBackgroundSetup> {
  try {
    const [row, photos] = await Promise.all([
      db.instagramStoryBackgroundSettings.findUnique({ where: { studioId } }),
      db.instagramStoryBackgroundPhoto.findMany({ where: { studioId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: STORY_BACKGROUND_LIMITS.maxPhotos }),
    ])
    const ids = new Set(photos.map((photo) => photo.id))
    return {
      ready: true,
      settings: {
        mode: STORY_BACKGROUND_MODES.find((value) => value === row?.mode) ?? STORY_BACKGROUND_DEFAULTS.mode,
        defaultPhotoId: row?.defaultPhotoId && ids.has(row.defaultPhotoId) ? row.defaultPhotoId : null,
        rotate: row?.rotate ?? false,
        overlay: STORY_PHOTO_OVERLAYS.find((value) => value === row?.overlay) ?? STORY_BACKGROUND_DEFAULTS.overlay,
      },
      photos: photos.map((photo) => ({ id: photo.id, url: photo.url, width: photo.width, height: photo.height, createdAt: photo.createdAt.toISOString() })),
      rotationCursor: row?.rotationCursor ?? 0,
    }
  } catch (error) {
    if (isMissingStorySchema(error)) return NOT_READY
    throw error
  }
}

/**
 * The background for a new story, worked out from the studio's settings. A rule story that takes
 * its turn in the rotation moves the rotation on (call `advance` only once the story is claimed).
 * Any database problem gives the plain background: a photo must never stop a story.
 */
export async function resolveStoryBackground(studioId: string, choice: StoryBackgroundChoice = "DEFAULT") {
  try {
    const setup = await loadStoryBackgroundSetup(studioId)
    if (!setup.ready) return { background: { kind: "PLAIN" } as StoryBackground, advance: async () => undefined }
    const picked = pickStoryBackground({ settings: setup.settings, photos: setup.photos, choice, rotationCursor: setup.rotationCursor })
    return {
      background: picked.background,
      advance: async () => {
        if (!picked.tookTurn) return
        await db.instagramStoryBackgroundSettings
          .update({ where: { studioId }, data: { rotationCursor: { increment: 1 } } })
          .catch((error) => console.warn("[instagram-stories] Could not move the photo rotation on", error instanceof Error ? error.message : error))
      },
    }
  } catch (error) {
    console.warn("[instagram-stories] Could not choose a story background; using the plain one", error instanceof Error ? error.message : error)
    return { background: { kind: "PLAIN" } as StoryBackground, advance: async () => undefined }
  }
}

export async function saveStoryBackgroundSettings(studioId: string, userId: string, settings: StoryBackgroundSettings) {
  try {
    await db.instagramStoryBackgroundSettings.upsert({
      where: { studioId },
      create: { studioId, ...settings, updatedById: userId },
      update: { ...settings, updatedById: userId },
    })
  } catch (error) {
    if (isMissingStorySchema(error)) throw new StoryBackgroundSchemaPendingError()
    throw error
  }
}

function storageConfig() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new StoryInputError("Photo storage isn't set up on this copy of CURRENT.", 500)
  return { url, key }
}

async function deleteStoredObject(path: string) {
  const { url, key } = storageConfig()
  const response = await fetch(`${url}/storage/v1/object/${encodeURIComponent(PUBLIC_STORAGE_BUCKET)}/${encodeStoragePath(path)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${key}`, apikey: key },
    signal: AbortSignal.timeout(10_000),
  })
  return response.ok
}

/**
 * Adds a photo to the studio's story photos. The photo is turned upright, shrunk to just cover a
 * story and saved as a JPEG without its camera details (location and so on), in the studio's own
 * story photo folder. The first photo becomes the one the rules use.
 */
export async function addStoryBackgroundPhoto(params: { studioId: string; userId: string; file: Blob }) {
  if (!STORY_PHOTO_UPLOAD_TYPES.some((type) => type === params.file.type)) throw new StoryInputError("Use a JPEG, PNG or WebP photo.")
  if (params.file.size > STORY_BACKGROUND_LIMITS.maxUploadBytes) throw new StoryInputError("That photo is too big. Try a smaller one (under 4 MB).")

  let count: number
  try {
    count = await db.instagramStoryBackgroundPhoto.count({ where: { studioId: params.studioId } })
  } catch (error) {
    if (isMissingStorySchema(error)) throw new StoryBackgroundSchemaPendingError()
    throw error
  }
  if (count >= STORY_BACKGROUND_LIMITS.maxPhotos) throw new StoryInputError(`You can keep up to ${STORY_BACKGROUND_LIMITS.maxPhotos} story photos. Remove one first.`)

  const input = Buffer.from(await params.file.arrayBuffer())
  let output: { data: Buffer; info: OutputInfo }
  try {
    const meta = await sharp(input, { limitInputPixels: 80_000_000 }).metadata()
    // The browser's word for the type isn't trusted: only a real JPEG, PNG or WebP is opened.
    if (!isAllowedStoryPhotoFormat(meta.format)) throw new StoryInputError("Use a JPEG, PNG or WebP photo.")
    const image = sharp(input, { limitInputPixels: 80_000_000 }).rotate()
    const upright = (meta.orientation ?? 1) >= 5
    const width = (upright ? meta.height : meta.width) ?? 0
    const height = (upright ? meta.width : meta.height) ?? 0
    if (Math.min(width, height) < STORY_BACKGROUND_LIMITS.minShortSide) {
      throw new StoryInputError(`That photo is too small for a full-screen story. Use one at least ${STORY_BACKGROUND_LIMITS.minShortSide} pixels on its short side.`)
    }
    output = await image
      .resize({ ...STORY_BACKGROUND_LIMITS.storedCover, fit: "outside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .toColourspace("srgb")
      .jpeg({ quality: 86, chromaSubsampling: "4:2:0" })
      .toBuffer({ resolveWithObject: true })
  } catch (error) {
    if (error instanceof StoryInputError) throw error
    throw new StoryInputError("That file couldn't be read as a photo. Try a JPEG or PNG.")
  }

  const { url: supabaseUrl, key } = storageConfig()
  const path = `${storyBackgroundStoragePrefix(params.studioId)}${Date.now()}-${randomBytes(6).toString("hex")}.jpg`
  const upload = await fetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(PUBLIC_STORAGE_BUCKET)}/${encodeStoragePath(path)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, apikey: key, "x-upsert": "false", "content-type": "image/jpeg" },
    body: new Uint8Array(output.data),
    signal: AbortSignal.timeout(20_000),
  })
  if (!upload.ok) {
    console.error("[instagram-stories] Story photo upload failed", upload.status, (await upload.text().catch(() => "")).slice(0, 300))
    throw new StoryInputError("The photo couldn't be saved. Please try again.", 502)
  }
  const publicUrl = buildPublicStorageUrl(path, PUBLIC_STORAGE_BUCKET)!

  try {
    const photo = await db.instagramStoryBackgroundPhoto.create({
      data: {
        studioId: params.studioId,
        url: publicUrl,
        storagePath: path,
        width: output.info.width,
        height: output.info.height,
        bytes: output.data.byteLength,
        createdById: params.userId,
      },
    })
    if (count === 0) {
      // The first photo: the owner almost certainly wants it used.
      await db.instagramStoryBackgroundSettings.upsert({
        where: { studioId: params.studioId },
        create: { studioId: params.studioId, mode: "PHOTO", defaultPhotoId: photo.id, updatedById: params.userId },
        update: { mode: "PHOTO", defaultPhotoId: photo.id, updatedById: params.userId },
      })
    }
    return photo
  } catch (error) {
    // Don't leave a file nobody can see: it was made a moment ago by this request.
    await deleteStoredObject(path).catch(() => false)
    if (isMissingStorySchema(error)) throw new StoryBackgroundSchemaPendingError()
    throw error
  }
}

/**
 * Takes a photo out of the studio's story photos. The file itself is only deleted when no story
 * was drawn on it (the log keeps showing those stories), and only from the story photo folder.
 */
export async function removeStoryBackgroundPhoto(studioId: string, photoId: string) {
  let photo: { id: string; storagePath: string } | null
  try {
    photo = await db.instagramStoryBackgroundPhoto.findFirst({ where: { id: photoId, studioId }, select: { id: true, storagePath: true } })
  } catch (error) {
    if (isMissingStorySchema(error)) throw new StoryBackgroundSchemaPendingError()
    throw error
  }
  if (!photo) throw new StoryInputError("That photo isn't in your story photos.", 404)

  await db.instagramStoryBackgroundPhoto.delete({ where: { id: photo.id } })
  const remaining = await db.instagramStoryBackgroundPhoto.count({ where: { studioId } })
  const settings = await db.instagramStoryBackgroundSettings.findUnique({ where: { studioId }, select: { defaultPhotoId: true } })
  if (settings && (settings.defaultPhotoId === photo.id || remaining === 0)) {
    await db.instagramStoryBackgroundSettings.update({
      where: { studioId },
      data: { defaultPhotoId: settings.defaultPhotoId === photo.id ? null : settings.defaultPhotoId, ...(remaining === 0 ? { mode: "PLAIN" } : {}) },
    })
  }

  const usedByStories = await db.instagramStoryPost.count({ where: { studioId, design: { path: ["background", "photoId"], equals: photo.id } } })
  const ownFolder = photo.storagePath.startsWith(storyBackgroundStoragePrefix(studioId)) && !photo.storagePath.includes("..")
  if (usedByStories === 0 && ownFolder) {
    const deleted = await deleteStoredObject(photo.storagePath).catch(() => false)
    if (!deleted) console.warn("[instagram-stories] Story photo file was not deleted", { studioId, photoId })
  }
}

// Ads, first step (29 Nov 2026): the clip library. A studio uploads raw clips straight to
// private storage (the same path vault videos use); each clip is then read once: its words by
// the captions service when one is set up, then tags from Claude. Every step runs inside a
// request the page makes and waits for, never in the background.
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { PRIVATE_STORAGE_BUCKET } from "@/lib/storage"
import { signStorageObject } from "@/lib/vault/storage-links"
import { AdsError, type AdsOwner } from "./access"
import { AdsAiError, isAdsAiConfigured, tagClipWithClaude } from "./claude"
import {
  ADS_CLIP_FOLDER,
  ClipTagsSchema,
  LIBRARY_TRANSCRIPT_CHARS,
  MAX_CLIPS_PER_STUDIO,
  MAX_CLIP_SECONDS,
  MAX_TITLE_LENGTH,
  cleanClipTags,
  clipCanBeTagged,
  clipStatusLabel,
  cuesToTranscript,
  readPoster,
  readSampleFrames,
  readStoredCues,
  readStoredFrames,
  titleFromFileName,
  type AdClipStatus,
  type AdTranscriptStatus,
  type ClipTags,
} from "./clip-logic"
import {
  CAPTIONS_GIVE_UP_MS,
  deleteClipCaptionAsset,
  fetchCaptionCues,
  getCaptionState,
  isCaptionServiceConfigured,
  startClipCaptions,
} from "./mux-captions"

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

const VIDEO_TYPES = new Set(["video/mp4", "video/quicktime", "video/webm"])

// Everything the page shows for a clip. The stills kept for tagging never leave the server.
const clipListSelect = {
  id: true,
  title: true,
  fileName: true,
  sizeBytes: true,
  durationSeconds: true,
  width: true,
  height: true,
  posterDataUrl: true,
  status: true,
  statusReason: true,
  transcriptStatus: true,
  transcript: true,
  tags: true,
  taggedAt: true,
  createdAt: true,
} satisfies Prisma.AdClipSelect

type ClipListRow = Prisma.AdClipGetPayload<{ select: typeof clipListSelect }>

function readTags(value: unknown): ClipTags | null {
  const parsed = ClipTagsSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function toClipView(row: ClipListRow) {
  const status = row.status as AdClipStatus
  const transcriptStatus = row.transcriptStatus as AdTranscriptStatus
  return {
    id: row.id,
    title: row.title,
    fileName: row.fileName,
    sizeBytes: Number(row.sizeBytes),
    durationSeconds: row.durationSeconds,
    width: row.width,
    height: row.height,
    poster: row.posterDataUrl,
    status,
    statusLabel: clipStatusLabel({ status, transcriptStatus, statusReason: row.statusReason }),
    statusReason: row.statusReason,
    transcriptStatus,
    transcript: row.transcript && row.transcript.length > LIBRARY_TRANSCRIPT_CHARS ? `${row.transcript.slice(0, LIBRARY_TRANSCRIPT_CHARS).trimEnd()}…` : row.transcript,
    tags: status === "READY" ? readTags(row.tags) : null,
    createdAt: row.createdAt.toISOString(),
  }
}

export type AdClipView = ReturnType<typeof toClipView>

export async function listClips(studioId: string) {
  const rows = await db.adClip.findMany({ where: { studioId }, orderBy: { createdAt: "desc" }, select: clipListSelect, take: MAX_CLIPS_PER_STUDIO })
  return rows.map(toClipView)
}

/** What the page needs to know about the set-up, in plain flags. */
export function adsSetup() {
  return { aiReady: isAdsAiConfigured(), wordsReady: isCaptionServiceConfigured(), storageReady: Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) }
}

function finiteNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

/**
 * Files a clip the browser has just uploaded. The path must sit in this studio's own ads
 * folder and the file must really be there; nothing a browser says about another studio's
 * files can be registered.
 */
export async function registerClip(owner: AdsOwner, body: unknown) {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const path = typeof input.path === "string" ? input.path : ""
  const fileName = typeof input.fileName === "string" ? input.fileName.trim().slice(0, 200) : ""
  const mimeType = typeof input.mimeType === "string" ? input.mimeType : ""
  const sizeBytes = finiteNumber(input.sizeBytes)
  const durationSeconds = finiteNumber(input.durationSeconds)

  if (!path.startsWith(`studio/${owner.studioId}/${ADS_CLIP_FOLDER}/`) || path.includes("..")) throw new AdsError("That upload doesn't belong to this studio.", 403)
  if (!fileName || !sizeBytes || sizeBytes <= 0) throw new AdsError("No file was sent.")
  if (!VIDEO_TYPES.has(mimeType)) throw new AdsError("Clips need to be MP4, MOV or WebM videos.")
  if (durationSeconds !== null && durationSeconds > MAX_CLIP_SECONDS) {
    throw new AdsError(`Clips can be up to ${MAX_CLIP_SECONDS / 60} minutes long. Trim this one, or upload it in parts.`)
  }
  if ((await db.adClip.count({ where: { studioId: owner.studioId } })) >= MAX_CLIPS_PER_STUDIO) {
    throw new AdsError(`The library holds ${MAX_CLIPS_PER_STUDIO} clips. Remove some before adding more.`)
  }

  const sourceUrl = await signStorageObject(PRIVATE_STORAGE_BUCKET, path, 24 * 60 * 60)
  if (!sourceUrl) throw new AdsError("The upload didn't arrive. Please try that clip again.")

  const frames = readSampleFrames(input.frames, durationSeconds)
  const width = finiteNumber(input.width)
  const height = finiteNumber(input.height)
  let clip
  try {
    clip = await db.adClip.create({
      data: {
        studioId: owner.studioId,
        uploadedById: owner.userId,
        title: titleFromFileName(fileName),
        fileName,
        storageBucket: PRIVATE_STORAGE_BUCKET,
        storagePath: path,
        mimeType,
        sizeBytes: BigInt(Math.round(sizeBytes)),
        durationSeconds: durationSeconds && durationSeconds > 0 ? durationSeconds : null,
        width: width && width > 0 ? Math.round(width) : null,
        height: height && height > 0 ? Math.round(height) : null,
        posterDataUrl: readPoster(input.poster),
        sampleFrames: frames.length ? frames : Prisma.DbNull,
      },
      select: { id: true },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AdsError("That clip is already in the library.", 409)
    throw error
  }

  // With the captions service set up, the words come first and the tags follow (see advanceClip).
  if (isCaptionServiceConfigured()) {
    try {
      const muxAssetId = await startClipCaptions({ sourceUrl, clipId: clip.id })
      await db.adClip.update({ where: { id: clip.id }, data: { muxAssetId, transcriptStatus: "PENDING" } })
    } catch (error) {
      console.warn(`[ads] captions could not start for a clip (${error instanceof Error ? error.message : "unknown"})`)
      await db.adClip.update({ where: { id: clip.id }, data: { transcriptStatus: "UNAVAILABLE" } })
    }
  }
  return loadClipView(owner.studioId, clip.id)
}

async function loadClipView(studioId: string, clipId: string) {
  const row = await db.adClip.findFirst({ where: { id: clipId, studioId }, select: clipListSelect })
  if (!row) throw new AdsError("That clip is no longer in the library.", 404)
  return toClipView(row)
}

/** Checks on a clip's captions and, once they're in, stores the words. */
async function collectWords(clip: { id: string; muxAssetId: string | null; createdAt: Date }) {
  const giveUp = (reason: string) => db.adClip.update({ where: { id: clip.id }, data: { transcriptStatus: "UNAVAILABLE", statusReason: reason } })
  if (!clip.muxAssetId) return giveUp("The words could not be read")
  try {
    const state = await getCaptionState(clip.muxAssetId)
    if (state.state === "preparing") {
      if (Date.now() - clip.createdAt.getTime() > CAPTIONS_GIVE_UP_MS) await giveUp("Reading the words took too long")
      return
    }
    if (state.state === "none") return giveUp(state.reason)
    const cues = await fetchCaptionCues(state.playbackId, state.trackId)
    await db.adClip.update({
      where: { id: clip.id },
      data: cues.length
        ? { transcriptStatus: "READY", transcript: cuesToTranscript(cues), transcriptCues: cues, muxPlaybackId: state.playbackId }
        : { transcriptStatus: "UNAVAILABLE", statusReason: "No speech was found", muxPlaybackId: state.playbackId },
    })
  } catch (error) {
    // A hiccup at the captions service: leave the clip waiting and look again on the next pass.
    console.warn(`[ads] captions check failed (${error instanceof Error ? error.message : "unknown"})`)
  }
}

/**
 * Moves one clip a step forward: collects its words if they're due, then tags it. Safe to call
 * as often as the page likes; a clip is only ever tagged by one request at a time.
 */
export async function advanceClip(owner: AdsOwner, clipId: string) {
  const where = { id: clipId, studioId: owner.studioId }
  let clip = await db.adClip.findFirst({
    where,
    select: { id: true, title: true, status: true, transcriptStatus: true, tagClaimedAt: true, muxAssetId: true, createdAt: true },
  })
  if (!clip) throw new AdsError("That clip is no longer in the library.", 404)

  if (clip.status !== "READY" && clip.transcriptStatus === "PENDING") {
    await collectWords(clip)
    clip = await db.adClip.findFirst({ where, select: { id: true, title: true, status: true, transcriptStatus: true, tagClaimedAt: true, muxAssetId: true, createdAt: true } })
    if (!clip) throw new AdsError("That clip is no longer in the library.", 404)
  }

  const progress = { status: clip.status as AdClipStatus, transcriptStatus: clip.transcriptStatus as AdTranscriptStatus, tagClaimedAt: clip.tagClaimedAt }
  if (!clipCanBeTagged(progress)) return loadClipView(owner.studioId, clipId)

  // Claim the clip: only the request whose update lands gets to tag it.
  const now = new Date()
  const claimed = await db.adClip.updateMany({
    where: { ...where, status: clip.status, tagClaimedAt: clip.tagClaimedAt },
    data: { status: "TAGGING", tagClaimedAt: now, statusReason: null },
  })
  if (claimed.count !== 1) return loadClipView(owner.studioId, clipId)

  const material = await db.adClip.findFirst({ where, select: { title: true, durationSeconds: true, sampleFrames: true, transcriptCues: true } })
  const frames = readStoredFrames(material?.sampleFrames)
  const cues = readStoredCues(material?.transcriptCues)
  const fail = (reason: string) => db.adClip.updateMany({ where: { ...where, tagClaimedAt: now }, data: { status: "FAILED", statusReason: reason, tagClaimedAt: null } })

  if (!frames.length && !cues.length) {
    await fail("We couldn't take any stills from this clip and found no speech in it. Try saving it as an MP4 and uploading it again.")
    return loadClipView(owner.studioId, clipId)
  }
  try {
    const { tags, usage } = await tagClipWithClaude({ title: material?.title ?? clip.title, durationSeconds: material?.durationSeconds ?? null, frames, cues })
    await db.adClip.updateMany({
      where: { ...where, tagClaimedAt: now },
      data: {
        status: "READY",
        statusReason: null,
        tagClaimedAt: null,
        tags: cleanClipTags(tags, material?.durationSeconds ?? null),
        tagModel: usage.model,
        tagInputTokens: usage.inputTokens,
        tagOutputTokens: usage.outputTokens,
        taggedAt: new Date(),
        // Tagged once: the stills have done their job.
        sampleFrames: Prisma.DbNull,
      },
    })
  } catch (error) {
    await fail(error instanceof AdsAiError ? error.message : "Tagging didn't finish. Try again.")
    if (!(error instanceof AdsAiError)) throw error
  }
  return loadClipView(owner.studioId, clipId)
}

export async function renameClip(owner: AdsOwner, clipId: string, body: unknown) {
  const title = typeof (body as { title?: unknown } | null)?.title === "string" ? (body as { title: string }).title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH) : ""
  if (!title) throw new AdsError("Give the clip a name.")
  const updated = await db.adClip.updateMany({ where: { id: clipId, studioId: owner.studioId }, data: { title } })
  if (updated.count !== 1) throw new AdsError("That clip is no longer in the library.", 404)
  return loadClipView(owner.studioId, clipId)
}

async function deleteStoredFile(bucket: string, path: string) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return
  const encodedPath = path.split("/").map((segment) => encodeURIComponent(segment)).join("/")
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, apikey: SUPABASE_SERVICE_ROLE_KEY },
  })
  if (!response.ok && response.status !== 404 && response.status !== 400) console.warn(`[ads] a removed clip's file could not be deleted (${response.status})`)
}

/** Removes a clip: its library entry, its file and its captions copy. Plans that used it say so. */
export async function removeClip(owner: AdsOwner, clipId: string) {
  const clip = await db.adClip.findFirst({ where: { id: clipId, studioId: owner.studioId }, select: { id: true, storageBucket: true, storagePath: true, muxAssetId: true } })
  if (!clip) throw new AdsError("That clip is no longer in the library.", 404)
  await db.adClip.delete({ where: { id: clip.id } })
  await deleteStoredFile(clip.storageBucket, clip.storagePath)
  if (clip.muxAssetId && isCaptionServiceConfigured()) {
    await deleteClipCaptionAsset(clip.muxAssetId).catch((error) => console.warn(`[ads] a removed clip's captions copy could not be deleted (${error instanceof Error ? error.message : "unknown"})`))
  }
}

/** A private one-hour link for playing a clip back on the Ads page. */
export async function clipPlaybackLink(owner: AdsOwner, clipId: string) {
  const clip = await db.adClip.findFirst({ where: { id: clipId, studioId: owner.studioId }, select: { storageBucket: true, storagePath: true, mimeType: true } })
  if (!clip) throw new AdsError("That clip is no longer in the library.", 404)
  const url = await signStorageObject(clip.storageBucket, clip.storagePath, 60 * 60)
  if (!url) throw new AdsError("That clip can't be played right now. Try again in a minute.", 503)
  return { url, mimeType: clip.mimeType }
}

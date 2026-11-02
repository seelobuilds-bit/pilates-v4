// Smaller streaming copies of vault videos (2 Nov 2026). With the studio's "Smaller vault videos"
// switch on, each uploaded video is sent to Mux (./mux) when it is saved, and the vault-videos cron
// (every 10 minutes) sends any it missed, including videos uploaded before the switch, and checks
// on copies still being made. Members get the copy only once it is ready and still belongs to the
// current file; otherwise, or with the switch off, they get the original exactly as before.
import { db } from "@/lib/db"
import { buildPublicStorageUrl } from "@/lib/storage"
import { getStudioFeatures } from "@/lib/studio-features/store"
import type { VaultPlayback } from "./folder-logic"
import { createMuxAsset, deleteMuxAsset, getMuxAssetState, isMuxConfigured, signMuxPlaybackUrl } from "./mux"
import { PLAYBACK_LINK_SECONDS, signStorageObject } from "./storage-links"
import {
  SMALLER_VIDEOS_SWITCH,
  uploadedSource,
  vaultVideoCopySelect,
  vaultVideoCopyStep,
  type VaultVideoCopyFields,
} from "./video-copy-logic"

export { SMALLER_VIDEOS_SWITCH, vaultVideoCopyLabel, vaultVideoCopySelect, type VaultVideoCopyFields } from "./video-copy-logic"

/** Mux fetches the original once, soon after it is sent; a day covers any queue on its side. */
const SOURCE_LINK_SECONDS = 24 * 60 * 60
/** A copy still not ready this long after it was sent is given up on; the original keeps playing. */
const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000
const SENDS_PER_RUN = 5
const CHECKS_PER_RUN = 25

async function isSwitchOn(studioId: string) {
  return (await getStudioFeatures(studioId))[SMALLER_VIDEOS_SWITCH] === true
}

/** The smaller copy's private link, when the switch is on and the copy matches the current file. */
export async function memberCopyPlayback(studioId: string, video: VaultVideoCopyFields): Promise<VaultPlayback | null> {
  if (video.muxStatus !== "ready" || !video.muxPlaybackId || !video.videoUrl || video.muxSourceUrl !== video.videoUrl) return null
  if (!isMuxConfigured() || !(await isSwitchOn(studioId))) return null
  const url = signMuxPlaybackUrl(video.muxPlaybackId, PLAYBACK_LINK_SECONDS)
  return url ? { kind: "file", url, trackable: true } : null
}

async function loadStudioVideo(studioId: string, videoId: string) {
  return db.vaultLesson.findFirst({
    where: { id: videoId, module: { course: { studioId } } },
    select: vaultVideoCopySelect,
  })
}

async function sendVideo(studioId: string, video: VaultVideoCopyFields) {
  const source = uploadedSource(video.videoUrl, studioId)
  if (!source || !video.videoUrl) return "skipped" as const

  // Claim the send, so the save and the cron never both make a copy of the same file.
  const claimed = await db.vaultLesson.updateMany({
    where: {
      id: video.id,
      videoUrl: video.videoUrl,
      OR: [{ muxSourceUrl: null }, { NOT: { muxSourceUrl: video.videoUrl } }, { muxStatus: "sending", muxCheckedAt: video.muxCheckedAt }],
    },
    data: { muxStatus: "sending", muxSourceUrl: video.videoUrl, muxAssetId: null, muxPlaybackId: null, muxCheckedAt: new Date() },
  })
  if (claimed.count !== 1) return "skipped" as const
  // A copy of the previous file is no use any more.
  if (video.muxAssetId) await forgetVaultVideoCopy(video.muxAssetId)

  try {
    const sourceUrl =
      source.visibility === "public"
        ? buildPublicStorageUrl(source.path, source.bucket)
        : await signStorageObject(source.bucket, source.path, SOURCE_LINK_SECONDS)
    if (!sourceUrl) throw new Error("Could not make a link to the original")
    const assetId = await createMuxAsset({ sourceUrl, lessonId: video.id })
    const saved = await db.vaultLesson.updateMany({
      where: { id: video.id, videoUrl: video.videoUrl, muxStatus: "sending" },
      data: { muxStatus: "sent", muxAssetId: assetId, muxCheckedAt: new Date() },
    })
    // The owner swapped the file while this was sending: drop the copy of the old one.
    if (saved.count !== 1) await forgetVaultVideoCopy(assetId)
    return "sent" as const
  } catch (error) {
    console.error(`[vault] could not send video ${video.id} for a smaller copy:`, error)
    await db.vaultLesson.updateMany({
      where: { id: video.id, videoUrl: video.videoUrl, muxStatus: "sending" },
      data: { muxStatus: "failed", muxCheckedAt: new Date() },
    })
    return "failed" as const
  }
}

async function checkVideo(video: VaultVideoCopyFields, now: Date) {
  if (!video.muxAssetId) return "skipped" as const
  const state = await getMuxAssetState(video.muxAssetId)
  const stillThisCopy = { id: video.id, muxAssetId: video.muxAssetId, muxStatus: "sent" }
  if (state.state === "ready") {
    await db.vaultLesson.updateMany({ where: stillThisCopy, data: { muxStatus: "ready", muxPlaybackId: state.playbackId, muxCheckedAt: now } })
    return "ready" as const
  }
  const tooLong = video.muxCheckedAt && now.getTime() - video.muxCheckedAt.getTime() > GIVE_UP_AFTER_MS
  if (state.state === "failed" || tooLong) {
    console.error(`[vault] smaller copy of video ${video.id} failed: ${state.state === "failed" ? state.reason : "not ready after a day"}`)
    await db.vaultLesson.updateMany({ where: stillThisCopy, data: { muxStatus: "failed", muxCheckedAt: now } })
    if (tooLong) await forgetVaultVideoCopy(video.muxAssetId)
    return "failed" as const
  }
  return "preparing" as const
}

/** Called after the owner saves a video. Never throws: the save has already worked. */
export async function sendVaultVideoForCopy(studioId: string, videoId: string) {
  try {
    if (!isMuxConfigured() || !(await isSwitchOn(studioId))) return
    const video = await loadStudioVideo(studioId, videoId)
    if (video && vaultVideoCopyStep(video, studioId) === "send") await sendVideo(studioId, video)
  } catch (error) {
    console.error(`[vault] smaller copy not started for video ${videoId}; the cron will try again:`, error)
  }
}

/** Removes a copy we no longer need (video deleted or its file replaced). Never throws. */
export async function forgetVaultVideoCopy(assetId: string | null | undefined) {
  if (!assetId || !isMuxConfigured()) return
  try {
    await deleteMuxAsset(assetId)
  } catch (error) {
    console.error(`[vault] could not delete Mux asset ${assetId}:`, error)
  }
}

/** The vault-videos cron: send what is missing, check what is being made. */
export async function processVaultVideoCopies(now = new Date()) {
  if (!isMuxConfigured()) return { skipped: "Mux keys are not set" }
  const settings = await db.studioFeatureSetting.findMany({ where: { key: SMALLER_VIDEOS_SWITCH }, select: { studioId: true, value: true } })
  const studioIds = settings.filter((setting) => setting.value === true).map((setting) => setting.studioId)
  const totals = { studios: studioIds.length, sent: 0, ready: 0, failed: 0, preparing: 0 }

  for (const studioId of studioIds) {
    const videos = await db.vaultLesson.findMany({
      where: { contentType: "video", videoUrl: { not: null }, module: { course: { studioId } } },
      select: vaultVideoCopySelect,
      orderBy: { createdAt: "desc" },
    })
    const toSend = videos.filter((video) => ["send", "retry"].includes(vaultVideoCopyStep(video, studioId, now)))
    const toCheck = videos.filter((video) => vaultVideoCopyStep(video, studioId, now) === "check")

    for (const video of toSend.slice(0, Math.max(0, SENDS_PER_RUN - totals.sent))) {
      const result = await sendVideo(studioId, video)
      if (result === "sent") totals.sent += 1
      if (result === "failed") totals.failed += 1
    }
    for (const video of toCheck.slice(0, CHECKS_PER_RUN)) {
      try {
        const result = await checkVideo(video, now)
        if (result !== "skipped") totals[result] += 1
      } catch (error) {
        console.error(`[vault] could not check the smaller copy of video ${video.id}:`, error)
      }
    }
  }
  return totals
}

// Rules for smaller vault video copies (./video-copies), kept free of database and network code
// so scripts/tests/vault-video-copies-logic.ts can check them directly.
import { classifyVaultVideoUrl, isStudioStorageObject } from "./folder-logic"

export const SMALLER_VIDEOS_SWITCH = "vault.smallerVideos"
/** A send that never finished (the server stopped mid-way) is tried again after this. */
const STUCK_SENDING_MS = 30 * 60 * 1000

export type VaultVideoCopyFields = {
  id: string
  videoUrl: string | null
  muxAssetId: string | null
  muxPlaybackId: string | null
  muxStatus: string | null
  muxSourceUrl: string | null
  muxCheckedAt: Date | null
}

export const vaultVideoCopySelect = {
  id: true,
  videoUrl: true,
  muxAssetId: true,
  muxPlaybackId: true,
  muxStatus: true,
  muxSourceUrl: true,
  muxCheckedAt: true,
} as const

/** Only the studio's own uploads are copied; YouTube, Vimeo and outside links play as they are. */
export function uploadedSource(videoUrl: string | null, studioId: string) {
  const source = classifyVaultVideoUrl(videoUrl)
  if (!source || source.kind !== "storage" || !isStudioStorageObject(source, studioId)) return null
  return source
}

/** What the cron should do with one video. */
export function vaultVideoCopyStep(video: VaultVideoCopyFields, studioId: string, now = new Date()): "send" | "check" | "retry" | "none" {
  if (!video.videoUrl || !uploadedSource(video.videoUrl, studioId)) return "none"
  if (video.muxSourceUrl !== video.videoUrl) return "send"
  if (video.muxStatus === "sent") return "check"
  if (video.muxStatus === "sending" && (!video.muxCheckedAt || now.getTime() - video.muxCheckedAt.getTime() > STUCK_SENDING_MS)) return "retry"
  return "none"
}

/** What the owner sees next to a video. */
export function vaultVideoCopyLabel(video: VaultVideoCopyFields, switchOn: boolean): "making" | "ready" | "failed" | null {
  if (!switchOn || !video.videoUrl || video.muxSourceUrl !== video.videoUrl) return null
  if (video.muxStatus === "ready") return "ready"
  if (video.muxStatus === "failed") return "failed"
  return "making"
}

import { PRIVATE_STORAGE_BUCKET } from "@/lib/storage"
import { PLAYBACK_LINK_SECONDS, signStorageObject } from "@/lib/vault/storage-links"
import { absoluteClassFlowUrl, classFlowStorageObject } from "./media-link-logic"

type MediaFields = { videoUrl?: string | null; pdfUrl?: string | null }

/**
 * Signed storage links (6 hours) for each uploaded class-flow video or PDF in `items`,
 * keyed by the saved address. Files outside the studio's folder, YouTube/Vimeo links and
 * anything that fails to sign are left out, so callers fall back to the saved address.
 */
export async function signClassFlowMediaLinks(studioId: string, items: MediaFields[]) {
  const saved = new Set<string>()
  for (const item of items) {
    if (item.videoUrl) saved.add(item.videoUrl)
    if (item.pdfUrl) saved.add(item.pdfUrl)
  }

  const links = new Map<string, string>()
  await Promise.all(
    Array.from(saved).map(async (url) => {
      const object = classFlowStorageObject(url, studioId, PRIVATE_STORAGE_BUCKET)
      if (!object) return
      const signed = await signStorageObject(object.bucket, object.path, PLAYBACK_LINK_SECONDS).catch(() => null)
      if (signed) links.set(url, signed)
    })
  )
  return links
}

/** For the web pages: adds playbackVideoUrl / playbackPdfUrl and keeps the saved addresses for editing. */
export function withClassFlowPlaybackLinks<T extends MediaFields>(item: T, links: Map<string, string>) {
  return {
    ...item,
    playbackVideoUrl: item.videoUrl ? links.get(item.videoUrl) ?? item.videoUrl : null,
    playbackPdfUrl: item.pdfUrl ? links.get(item.pdfUrl) ?? item.pdfUrl : null,
  }
}

/** For the apps: they open the link outside the app, so it must be a full, signed address. */
export function withClassFlowAppLinks<T extends MediaFields>(item: T, links: Map<string, string>, origin: string) {
  return {
    ...item,
    videoUrl: item.videoUrl ? links.get(item.videoUrl) ?? absoluteClassFlowUrl(item.videoUrl, origin) : null,
    pdfUrl: item.pdfUrl ? links.get(item.pdfUrl) ?? absoluteClassFlowUrl(item.pdfUrl, origin) : null,
  }
}

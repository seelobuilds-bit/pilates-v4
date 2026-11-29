// Pure helpers for class flow video links (display only).

const YOUTUBE_PATTERNS = [
  /youtube\.com\/watch\?(?:.*&)?v=([\w-]{6,})/i,
  /youtu\.be\/([\w-]{6,})/i,
  /youtube\.com\/(?:embed|shorts|live)\/([\w-]{6,})/i,
]

export function youTubeVideoId(url: string | null | undefined) {
  if (!url) return null
  for (const pattern of YOUTUBE_PATTERNS) {
    const match = url.match(pattern)
    if (match) return match[1]
  }
  return null
}

export function vimeoVideoId(url: string | null | undefined) {
  if (!url || !/vimeo\.com/i.test(url)) return null
  const match = url.match(/vimeo\.com\/(?:video\/)?(\d+)/i)
  return match ? match[1] : null
}

export function isYouTube(url: string | null | undefined) {
  return Boolean(url && /youtube\.com|youtu\.be/i.test(url))
}

export function isVimeo(url: string | null | undefined) {
  return Boolean(url && /vimeo\.com/i.test(url))
}

export function youTubeEmbedUrl(url: string) {
  const id = youTubeVideoId(url)
  return id ? `https://www.youtube.com/embed/${id}` : url.replace("watch?v=", "embed/")
}

export function vimeoEmbedUrl(url: string) {
  const id = vimeoVideoId(url) ?? url.split("/").pop()
  return `https://player.vimeo.com/video/${id}`
}

/**
 * A video file the browser can draw a still from: a full https link (signed storage link or a
 * plain .mp4 address). The saved "/api/media?..." address streams through the server, so it is
 * never used just to draw a still.
 */
export function stillFrameSource(url: string | null | undefined) {
  if (!url || isYouTube(url) || isVimeo(url)) return null
  if (!/^https?:\/\//i.test(url)) return null
  return url.includes("#") ? url : `${url}#t=0.5`
}

/** Uploaded files are saved as addresses on our own storage. */
export function isUploadedAsset(url: string | null | undefined): boolean {
  if (!url) return false
  return url.startsWith("/uploads") || url.startsWith("/api/media") || url.startsWith("http://") || url.startsWith("https://")
}

// Runs in the owner's browser before a clip uploads: reads its length and size and takes a few
// small stills from it. The stills are what the tagger looks at, and one becomes the picture in
// the library. Best effort: a clip the browser can't open (some phone formats on some
// computers) still uploads, just without stills.

export type ClipReading = {
  durationSeconds: number | null
  width: number | null
  height: number | null
  poster: string | null
  frames: { atSeconds: number; dataUrl: string }[]
}

const FRAME_COUNT = 6
const FRAME_LONG_SIDE = 512
const POSTER_LONG_SIDE = 240
const LOAD_TIMEOUT_MS = 15_000
const SEEK_TIMEOUT_MS = 8_000

function once(target: HTMLVideoElement, event: string, timeoutMs: number) {
  return new Promise<boolean>((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer)
      target.removeEventListener(event, onEvent)
      target.removeEventListener("error", onError)
      resolve(ok)
    }
    const onEvent = () => done(true)
    const onError = () => done(false)
    const timer = setTimeout(() => done(false), timeoutMs)
    target.addEventListener(event, onEvent, { once: true })
    target.addEventListener("error", onError, { once: true })
  })
}

function draw(video: HTMLVideoElement, longSide: number, quality: number) {
  const scale = Math.min(1, longSide / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(2, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(2, Math.round(video.videoHeight * scale))
  const context = canvas.getContext("2d")
  if (!context) return null
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  const dataUrl = canvas.toDataURL("image/jpeg", quality)
  return dataUrl.startsWith("data:image/jpeg;base64,") ? dataUrl : null
}

export async function readClipInBrowser(file: File): Promise<ClipReading> {
  const reading: ClipReading = { durationSeconds: null, width: null, height: null, poster: null, frames: [] }
  const url = URL.createObjectURL(file)
  const video = document.createElement("video")
  video.muted = true
  video.playsInline = true
  video.preload = "auto"
  try {
    const loaded = once(video, "loadeddata", LOAD_TIMEOUT_MS)
    video.src = url
    if (!(await loaded) || !video.videoWidth || !video.videoHeight) return reading
    reading.width = video.videoWidth
    reading.height = video.videoHeight
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null
    reading.durationSeconds = duration
    if (!duration) return reading

    const count = duration < 4 ? 3 : FRAME_COUNT
    for (let index = 0; index < count; index += 1) {
      const atSeconds = Math.min(duration - 0.05, ((index + 0.5) / count) * duration)
      const seeked = once(video, "seeked", SEEK_TIMEOUT_MS)
      video.currentTime = atSeconds
      if (!(await seeked)) break
      const dataUrl = draw(video, FRAME_LONG_SIDE, 0.72)
      if (dataUrl) reading.frames.push({ atSeconds: Math.round(atSeconds * 10) / 10, dataUrl })
      // The second still (a moment in, past any black first frame) is the library picture.
      if (index === Math.min(1, count - 1)) reading.poster = draw(video, POSTER_LONG_SIDE, 0.6)
    }
    return reading
  } catch {
    return reading
  } finally {
    video.removeAttribute("src")
    video.load()
    URL.revokeObjectURL(url)
  }
}

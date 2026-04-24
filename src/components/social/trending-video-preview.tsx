"use client"

import { useRef, useState } from "react"
import { Pause, Play, Video } from "lucide-react"

type TrendingVideoPreviewProps = {
  platform: "INSTAGRAM" | "TIKTOK"
  postUrl: string
  videoUrl: string | null
  thumbnailUrl: string | null
  title?: string
  onError?: () => void
}

function getTikTokEmbedUrl(postUrl: string) {
  try {
    const url = new URL(postUrl)
    const match = url.pathname.match(/\/video\/(\d+)/)
    return match?.[1] ? `https://www.tiktok.com/embed/v2/${match[1]}` : null
  } catch {
    return null
  }
}

export function TrendingVideoPreview({ platform, postUrl, videoUrl, thumbnailUrl, title, onError }: TrendingVideoPreviewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [failed, setFailed] = useState(false)

  const tiktokEmbedUrl = platform === "TIKTOK" ? getTikTokEmbedUrl(postUrl) : null
  const hasPlayableVideo = Boolean(videoUrl && !failed)

  async function togglePlayback() {
    const video = videoRef.current
    if (!video) return

    if (video.paused) {
      try {
        await video.play()
        setIsPlaying(true)
      } catch {
        setFailed(true)
        onError?.()
      }
    } else {
      video.pause()
      setIsPlaying(false)
    }
  }

  function handleVideoError() {
    setFailed(true)
    setIsPlaying(false)
    onError?.()
  }

  function handleTimeUpdate() {
    const video = videoRef.current
    if (!video?.duration) return
    setProgress(Math.min(100, Math.max(0, (video.currentTime / video.duration) * 100)))
  }

  if (!hasPlayableVideo) {
    if (tiktokEmbedUrl) {
      return (
        <iframe
          src={tiktokEmbedUrl}
          title={title || "TikTok video preview"}
          className="h-full w-full border-0 bg-black"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          loading="lazy"
        />
      )
    }

    return thumbnailUrl ? (
      <img src={thumbnailUrl} alt={title || ""} className="h-full w-full object-cover" />
    ) : (
      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-pink-100 to-violet-100">
        <Video className="h-12 w-12 text-violet-300" />
      </div>
    )
  }

  return (
    <>
      <video
        ref={videoRef}
        src={videoUrl || undefined}
        poster={thumbnailUrl || undefined}
        playsInline
        preload="metadata"
        className="h-full w-full object-cover"
        onError={handleVideoError}
        onPause={() => setIsPlaying(false)}
        onPlay={() => setIsPlaying(true)}
        onTimeUpdate={handleTimeUpdate}
      />
      <button
        type="button"
        onClick={togglePlayback}
        className="absolute left-1/2 top-1/2 z-10 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur-sm transition hover:bg-black/70"
        aria-label={isPlaying ? "Pause video preview" : "Play video preview"}
      >
        {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
      </button>
      <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/25">
        <div className="h-full bg-white transition-[width]" style={{ width: `${progress}%` }} />
      </div>
    </>
  )
}

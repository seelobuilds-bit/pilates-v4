"use client"

import { useEffect, useRef } from "react"

export type VaultPlayback =
  | { kind: "file"; url: string; trackable: true }
  | { kind: "embed"; url: string; trackable: false }

export type VaultPlayerReport = { position: number; furthest: number; duration: number | null }

/**
 * Plays one vault video and reports how far the member got. "Furthest" starts where their earlier
 * watching reached and only moves with normal playback from there, so skipping ahead (even before
 * pressing play again) doesn't count as watching. Reports go out every few seconds while playing,
 * on pause, at the end and when the page is hidden or closed.
 */
export function VaultVideoPlayer({
  playback,
  title,
  resumeSeconds,
  watchedSeconds,
  reportEverySeconds,
  onReport,
}: {
  playback: VaultPlayback
  title: string
  resumeSeconds: number
  /** How far this member's normal playback has already got. */
  watchedSeconds: number
  reportEverySeconds: number
  onReport: (report: VaultPlayerReport, options: { closing: boolean }) => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const furthestRef = useRef(0)
  const lastTimeRef = useRef(0)
  const lastReportRef = useRef<{ at: number; furthest: number; position: number }>({ at: 0, furthest: -1, position: -1 })
  const onReportRef = useRef(onReport)

  useEffect(() => {
    onReportRef.current = onReport
  }, [onReport])

  useEffect(() => {
    const video = videoRef.current
    if (!video || playback.kind !== "file") return
    furthestRef.current = Math.max(0, watchedSeconds)
    lastTimeRef.current = 0
    lastReportRef.current = { at: 0, furthest: -1, position: -1 }

    const duration = () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null)
    const send = (closing: boolean, force = false) => {
      const position = video.currentTime || 0
      const furthest = furthestRef.current
      const last = lastReportRef.current
      const changed = Math.abs(furthest - last.furthest) >= 1 || Math.abs(position - last.position) >= 2
      if (!force && !changed) return
      lastReportRef.current = { at: Date.now(), furthest, position }
      onReportRef.current({ position, furthest, duration: duration() }, { closing })
    }

    const handleLoaded = () => {
      const length = duration()
      if (resumeSeconds > 5 && (!length || resumeSeconds < length - 5)) {
        video.currentTime = resumeSeconds
      }
      lastTimeRef.current = video.currentTime
    }
    const handleTime = () => {
      const now = video.currentTime
      const step = now - lastTimeRef.current
      // Normal playback moves a fraction of a second between updates; a jump is a seek. Watching
      // only counts while playing on from the furthest point reached, not from a skipped-to spot.
      if (step >= 0 && step <= 3 && !video.seeking && lastTimeRef.current <= furthestRef.current + 3) {
        furthestRef.current = Math.max(furthestRef.current, now)
      }
      lastTimeRef.current = now
      if (!video.paused && Date.now() - lastReportRef.current.at >= reportEverySeconds * 1000) send(false)
    }
    const handleSeeked = () => {
      lastTimeRef.current = video.currentTime
    }
    const handlePause = () => send(false)
    const handleEnded = () => {
      const length = duration()
      if (length && length - furthestRef.current <= 3) furthestRef.current = length
      send(false, true)
    }
    const handleHidden = () => {
      if (document.visibilityState === "hidden") send(true)
    }
    const handlePageHide = () => send(true)

    video.addEventListener("loadedmetadata", handleLoaded)
    video.addEventListener("timeupdate", handleTime)
    video.addEventListener("seeked", handleSeeked)
    video.addEventListener("pause", handlePause)
    video.addEventListener("ended", handleEnded)
    document.addEventListener("visibilitychange", handleHidden)
    window.addEventListener("pagehide", handlePageHide)
    return () => {
      // Switching videos: save where this one got to (the page stays open, so not a closing report).
      send(false)
      video.removeEventListener("loadedmetadata", handleLoaded)
      video.removeEventListener("timeupdate", handleTime)
      video.removeEventListener("seeked", handleSeeked)
      video.removeEventListener("pause", handlePause)
      video.removeEventListener("ended", handleEnded)
      document.removeEventListener("visibilitychange", handleHidden)
      window.removeEventListener("pagehide", handlePageHide)
    }
    // The starting points (resume and watched-so-far) only matter when a video first loads.
  }, [playback, reportEverySeconds])

  if (playback.kind === "embed") {
    return (
      <iframe
        key={playback.url}
        src={playback.url}
        title={title}
        className="h-full w-full"
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
        allowFullScreen
      />
    )
  }

  return (
    <video
      key={playback.url}
      ref={videoRef}
      src={playback.url}
      title={title}
      className="h-full w-full bg-black"
      controls
      playsInline
      preload="metadata"
      controlsList="nodownload"
    />
  )
}

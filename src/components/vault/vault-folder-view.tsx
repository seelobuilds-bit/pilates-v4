"use client"

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, Check, Loader2, Lock, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import { VaultLoginPanel } from "@/components/vault/vault-login-panel"
import { VaultVideoPlayer, type VaultPlayback, type VaultPlayerReport } from "@/components/vault/vault-video-player"

export type MemberVaultVideo = {
  id: string
  title: string
  description: string | null
  durationSeconds: number | null
  isFree: boolean
  access: "watch" | "login" | "locked"
  isDone: boolean
  watchedPercent: number
  resumeSeconds: number
  watchedSeconds: number
}

type FolderResponse = {
  signedIn: boolean
  joinUrl: string | null
  player: { reportEverySeconds: number; watchedToEndPercent: number }
  folder: {
    id: string
    slug: string
    title: string
    description: string | null
    videoCount: number
    doneCount: number
    isLegacyPaidCourse: boolean
  }
  videos: MemberVaultVideo[]
}

export function formatVaultDuration(seconds: number | null) {
  if (!seconds) return null
  const minutes = Math.round(seconds / 60)
  return minutes < 1 ? "Under 1 min" : `${minutes} min`
}

function videoSubtitle(video: MemberVaultVideo) {
  const parts = [formatVaultDuration(video.durationSeconds)]
  if (video.isDone) parts.push("Watched")
  else if (video.watchedPercent > 0) parts.push(`${video.watchedPercent}% watched`)
  return parts.filter(Boolean).join(" · ")
}

export function VaultFolderView({
  subdomain,
  slug,
  initialVideoId,
  primaryColor,
  studioName,
  renderLegacyCourse,
}: {
  subdomain: string
  slug: string
  initialVideoId: string | null
  primaryColor: string
  studioName: string | null
  /** Old one-off paid courses keep their own page and checkout. */
  renderLegacyCourse: (courseId: string) => ReactNode
}) {
  const [data, setData] = useState<FolderResponse | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(initialVideoId)
  const [playback, setPlayback] = useState<{ videoId: string; playback: VaultPlayback } | null>(null)
  const [playbackError, setPlaybackError] = useState<string | null>(null)
  const [savingDone, setSavingDone] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch(`/api/booking/${subdomain}/vault/folders/${encodeURIComponent(slug)}`, {
      headers: storedClientAuthHeaders(subdomain),
      cache: "no-store",
    })
    if (!res.ok) {
      setLoadError(res.status === 404 ? "This folder isn't available." : "The videos couldn't load. Please refresh the page.")
      return
    }
    const next = (await res.json()) as FolderResponse
    setData(next)
    setLoadError(null)
    setSelectedId((current) => {
      if (current && next.videos.some((video) => video.id === current)) return current
      const firstToWatch = next.videos.find((video) => video.access === "watch" && !video.isDone)
      return (firstToWatch || next.videos[0])?.id ?? null
    })
  }, [slug, subdomain])

  useEffect(() => {
    void load()
  }, [load])

  const selected = useMemo(() => data?.videos.find((video) => video.id === selectedId) ?? null, [data, selectedId])
  const selectedCanWatch = selected?.access === "watch"

  useEffect(() => {
    if (!selected || !selectedCanWatch) return
    if (playback?.videoId === selected.id) return
    let cancelled = false
    setPlaybackError(null)
    void (async () => {
      const res = await fetch(`/api/booking/${subdomain}/vault/videos/${selected.id}/play`, {
        headers: storedClientAuthHeaders(subdomain),
        cache: "no-store",
      })
      const body = await res.json().catch(() => null)
      if (cancelled) return
      if (!res.ok || !body?.playback) {
        setPlaybackError(body?.error || "This video can't be played right now.")
        return
      }
      setPlayback({ videoId: selected.id, playback: body.playback })
    })()
    return () => {
      cancelled = true
    }
  }, [playback?.videoId, selected, selectedCanWatch, subdomain])

  const applyProgress = useCallback((videoId: string, progress: { isDone?: boolean; watchedPercent?: number; resumeSeconds?: number; watchedSeconds?: number }) => {
    setData((current) => {
      if (!current) return current
      const videos = current.videos.map((video) =>
        video.id === videoId
          ? {
              ...video,
              isDone: progress.isDone ?? video.isDone,
              watchedPercent: progress.watchedPercent ?? video.watchedPercent,
              resumeSeconds: progress.resumeSeconds ?? video.resumeSeconds,
              watchedSeconds: progress.watchedSeconds ?? video.watchedSeconds,
            }
          : video
      )
      return { ...current, videos, folder: { ...current.folder, doneCount: videos.filter((video) => video.isDone).length } }
    })
  }, [])

  const sendProgress = useCallback(
    async (videoId: string, body: object, closing = false) => {
      const res = await fetch(`/api/booking/${subdomain}/vault/videos/${videoId}/progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...storedClientAuthHeaders(subdomain) },
        body: JSON.stringify(body),
        keepalive: closing,
      }).catch(() => null)
      if (!res || !res.ok || closing) return null
      const result = await res.json().catch(() => null)
      if (result?.saved) applyProgress(videoId, result)
      return result
    },
    [applyProgress, subdomain]
  )

  const handleReport = useCallback(
    (report: VaultPlayerReport, options: { closing: boolean }) => {
      if (!playback) return
      void sendProgress(playback.videoId, report, options.closing)
    },
    [playback, sendProgress]
  )

  async function toggleDone(video: MemberVaultVideo) {
    if (video.access !== "watch" || savingDone) return
    setSavingDone(true)
    applyProgress(video.id, { isDone: !video.isDone })
    const result = await sendProgress(video.id, { done: !video.isDone })
    if (!result?.saved) applyProgress(video.id, { isDone: video.isDone })
    setSavingDone(false)
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-gray-50 px-4 text-center">
        <p className="text-gray-700">{loadError}</p>
        <Button asChild variant="outline">
          <Link href={`/${subdomain}/vault`}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            All videos
          </Link>
        </Button>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
      </div>
    )
  }

  if (data.folder.isLegacyPaidCourse) return <>{renderLegacyCourse(data.folder.id)}</>

  const returnTo = selected ? `/${subdomain}/vault/watch/${selected.id}` : `/${subdomain}/vault/${data.folder.slug}`

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
        <Link href={`/${subdomain}/vault`} className="inline-flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          All videos{studioName ? ` · ${studioName}` : ""}
        </Link>

        <div className="mt-4 flex flex-col gap-1">
          <h1 className="text-2xl font-semibold text-gray-900 sm:text-3xl">{data.folder.title}</h1>
          {data.folder.description ? <p className="max-w-2xl text-gray-600">{data.folder.description}</p> : null}
          {data.signedIn && data.folder.videoCount > 0 ? (
            <p className="text-sm text-gray-500">
              {data.folder.doneCount} of {data.folder.videoCount} done
            </p>
          ) : null}
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-gray-900">
              {selected && selectedCanWatch && playback?.videoId === selected.id ? (
                <VaultVideoPlayer
                  playback={playback.playback}
                  title={selected.title}
                  resumeSeconds={selected.resumeSeconds}
                  watchedSeconds={selected.watchedSeconds}
                  reportEverySeconds={data.player.reportEverySeconds}
                  onReport={handleReport}
                />
              ) : selected && selectedCanWatch ? (
                <div className="flex h-full items-center justify-center p-6 text-center text-white/80">
                  {playbackError ? <p>{playbackError}</p> : <Loader2 className="h-8 w-8 animate-spin" />}
                </div>
              ) : selected?.access === "locked" ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-white">
                  <Lock className="h-8 w-8" />
                  <p className="text-lg font-medium">This video is for Vault subscribers</p>
                  {data.joinUrl ? (
                    <Button asChild style={{ backgroundColor: primaryColor }}>
                      <Link href={data.joinUrl}>Join the Vault</Link>
                    </Button>
                  ) : (
                    <p className="max-w-sm text-sm text-white/70">Subscriptions aren&apos;t open yet. Ask the studio about the Vault.</p>
                  )}
                  {!data.signedIn ? (
                    <p className="text-sm text-white/70">Already a subscriber? Log in below.</p>
                  ) : null}
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-white">
                  <Play className="h-8 w-8" />
                  <p className="text-lg font-medium">{selected ? "Log in to watch this free video" : "No videos yet"}</p>
                </div>
              )}
            </div>

            {selected ? (
              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-gray-900">{selected.title}</h2>
                  <p className="text-sm text-gray-500">{videoSubtitle(selected)}</p>
                  {selected.description ? <p className="mt-2 whitespace-pre-line text-gray-700">{selected.description}</p> : null}
                </div>
                {selectedCanWatch ? (
                  <Button
                    variant={selected.isDone ? "outline" : "default"}
                    onClick={() => toggleDone(selected)}
                    disabled={savingDone}
                    style={selected.isDone ? undefined : { backgroundColor: primaryColor }}
                    className="shrink-0"
                  >
                    <Check className="mr-2 h-4 w-4" />
                    {selected.isDone ? "Done · undo" : "Mark as done"}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {!data.signedIn ? (
              <div className="mt-6">
                <VaultLoginPanel subdomain={subdomain} returnTo={returnTo} primaryColor={primaryColor} onLoggedIn={() => void load()} />
              </div>
            ) : null}
          </div>

          <ol className="flex flex-col gap-2" aria-label="Videos in this folder">
            {data.videos.map((video) => {
              const active = video.id === selectedId
              return (
                <li key={video.id}>
                  <div
                    className={`flex items-center gap-3 rounded-xl border bg-white p-3 transition ${active ? "border-gray-900" : "border-gray-200 hover:border-gray-300"}`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleDone(video)}
                      disabled={video.access !== "watch"}
                      aria-label={video.access !== "watch" ? "Locked" : video.isDone ? `Mark ${video.title} as not done` : `Mark ${video.title} as done`}
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${
                        video.access === "locked"
                          ? "border-transparent bg-gray-100 text-gray-400"
                          : video.isDone
                            ? "border-green-600 bg-green-600 text-white"
                            : "border-gray-300 text-transparent hover:text-gray-300"
                      }`}
                    >
                      {video.access === "locked" ? <Lock className="h-3.5 w-3.5" /> : <Check className="h-4 w-4" />}
                    </button>
                    <button type="button" onClick={() => setSelectedId(video.id)} className="min-w-0 flex-1 text-left">
                      <span className={`block truncate text-sm font-medium ${video.access === "locked" ? "text-gray-500" : "text-gray-900"}`}>{video.title}</span>
                      <span className="block text-xs text-gray-500">{videoSubtitle(video) || (video.isFree ? "Free" : "Subscribers")}</span>
                    </button>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${video.isFree ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"}`}
                    >
                      {video.isFree ? "Free" : "Subscribers"}
                    </span>
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
      </div>
    </div>
  )
}

"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Film, Loader2, Play, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { ADS_CLIP_FOLDER, MAX_CLIP_SECONDS, SEGMENT_USE_LABELS, SHOT_TYPE_LABELS } from "@/lib/ads/clip-logic"
import { DirectUploadError, uploadFileDirect } from "@/lib/direct-upload"
import { readClipInBrowser } from "./clip-reader"
import { formatCut, formatSeconds, formatSize, readError, type AdClipView, type AdsSetup } from "./types"

type UploadRow = { key: string; name: string; step: "reading" | "uploading" | "filing" | "failed"; fraction: number; error?: string }

const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"]
const RECHECK_MS = 6_000
/** Stop asking after this many passes (about ten minutes); the next visit picks the clip up again. */
const MAX_PASSES = 100

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function StatusChip({ clip }: { clip: AdClipView }) {
  const tone =
    clip.status === "READY" ? "bg-emerald-50 text-emerald-700" : clip.status === "FAILED" ? "bg-amber-50 text-amber-800" : "bg-gray-100 text-gray-700"
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
      {clip.status === "WAITING" || clip.status === "TAGGING" ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
      {clip.statusLabel}
    </span>
  )
}

function ClipCard({ clip, onPlay, onRemove, onRetry }: { clip: AdClipView; onPlay: () => void; onRemove: () => void; onRetry: () => void }) {
  const [open, setOpen] = useState(false)
  const tags = clip.tags
  return (
    <li className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
      <button type="button" onClick={onPlay} className="group relative block aspect-[4/5] w-full overflow-hidden bg-gray-900" aria-label={`Play ${clip.title}`}>
        {clip.poster ? (
          <img src={clip.poster} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-gray-500">
            <Film className="h-8 w-8" />
          </span>
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition group-hover:bg-black/20">
          <span className="rounded-full bg-white/90 p-2 text-gray-900 opacity-0 transition group-hover:opacity-100">
            <Play className="h-4 w-4" />
          </span>
        </span>
        {clip.durationSeconds ? (
          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white">{formatSeconds(clip.durationSeconds)}</span>
        ) : null}
      </button>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-semibold text-gray-900">{clip.title}</p>
          <StatusChip clip={clip} />
        </div>
        {tags ? (
          <>
            <p className="text-xs font-medium text-gray-500">{SHOT_TYPE_LABELS[tags.shotType]}</p>
            <p className="text-sm text-gray-700">{tags.summary}</p>
            {tags.bestFor.length ? <p className="text-xs text-gray-500">Good for: {tags.bestFor.map((use) => SEGMENT_USE_LABELS[use]).join(", ")}</p> : null}
            {!tags.usable ? <p className="text-xs text-amber-800">Left out of edit plans: {tags.qualityNote || "not usable as it is."}</p> : null}
          </>
        ) : clip.status === "FAILED" ? (
          <div className="space-y-2">
            <p className="text-sm text-amber-800">{clip.statusReason || "This clip couldn't be tagged."}</p>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : (
          <p className="text-sm text-gray-500">
            {clip.transcriptStatus === "PENDING" ? "Listening for what's said in the clip. This takes a minute or two." : "Looking at the clip and noting its best moments."}
          </p>
        )}
        {tags && (tags.moments.length > 0 || clip.transcript) ? (
          <div className="mt-auto pt-1">
            <button type="button" onClick={() => setOpen((value) => !value)} className="text-xs font-medium text-gray-700 underline underline-offset-2">
              {open ? "Hide details" : `Best moments${tags.moments.length ? ` (${tags.moments.length})` : ""}${clip.transcript ? " and what's said" : ""}`}
            </button>
            {open ? (
              <div className="mt-2 space-y-2 text-xs text-gray-700">
                {tags.moments.map((moment, index) => (
                  <p key={index}>
                    <span className="font-semibold text-gray-900">
                      {formatCut(moment.startSeconds)} to {formatCut(moment.endSeconds)}
                    </span>
                    {moment.hookStrength === "high" ? <span className="ml-1 rounded bg-emerald-50 px-1 text-emerald-700">strong opening</span> : null}
                    <span className="block">{moment.what}</span>
                  </p>
                ))}
                {clip.transcript ? (
                  <p className="rounded-lg bg-gray-50 p-2 text-gray-600">
                    <span className="font-semibold text-gray-900">What&apos;s said: </span>
                    {clip.transcript}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="flex items-center justify-between pt-1 text-xs text-gray-400">
          <span>{formatSize(clip.sizeBytes)}</span>
          <button type="button" onClick={onRemove} className="inline-flex items-center gap-1 text-gray-500 hover:text-gray-900" aria-label={`Remove ${clip.title}`}>
            <Trash2 className="h-3.5 w-3.5" />
            Remove
          </button>
        </div>
      </div>
    </li>
  )
}

export function ClipLibrary({ clips, setup, onClipsChange }: { clips: AdClipView[]; setup: AdsSetup; onClipsChange: (update: (clips: AdClipView[]) => AdClipView[]) => void }) {
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [playing, setPlaying] = useState<{ title: string; url: string | null; error?: string } | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement | null>(null)
  const following = useRef(new Set<string>())
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const putClip = useCallback(
    (clip: AdClipView) => onClipsChange((current) => (current.some((entry) => entry.id === clip.id) ? current.map((entry) => (entry.id === clip.id ? clip : entry)) : [clip, ...current])),
    [onClipsChange]
  )

  // Keeps asking the server to move a clip on until it is tagged (or needs a look).
  const follow = useCallback(
    async (clipId: string) => {
      if (following.current.has(clipId)) return
      following.current.add(clipId)
      try {
        for (let pass = 0; pass < MAX_PASSES && alive.current; pass += 1) {
          const response = await fetch(`/api/studio/ads/clips/${clipId}/process`, { method: "POST" }).catch(() => null)
          if (!alive.current) return
          if (response?.status === 404) return
          if (response?.ok) {
            const body = (await response.json().catch(() => null)) as { clip?: AdClipView } | null
            if (body?.clip) {
              putClip(body.clip)
              if (body.clip.status === "READY" || body.clip.status === "FAILED") return
            }
          }
          await wait(RECHECK_MS)
        }
      } finally {
        following.current.delete(clipId)
      }
    },
    [putClip]
  )

  // Clips left unfinished by an earlier visit carry on from where they were.
  useEffect(() => {
    for (const clip of clips) if (clip.status === "WAITING" || clip.status === "TAGGING") void follow(clip.id)
  }, [clips, follow])

  const setUpload = (key: string, change: Partial<UploadRow> | null) =>
    setUploads((rows) => (change === null ? rows.filter((row) => row.key !== key) : rows.map((row) => (row.key === key ? { ...row, ...change } : row))))

  const addFiles = async (files: File[]) => {
    setNotice(null)
    const videos = files.filter((file) => VIDEO_TYPES.includes(file.type))
    if (videos.length < files.length) setNotice("Some files were skipped: clips need to be MP4, MOV or WebM videos.")
    const rows = videos.map((file, index) => ({ key: `${Date.now()}-${index}-${file.name}`, name: file.name, step: "reading" as const, fraction: 0 }))
    setUploads((current) => [...current, ...rows])

    // One at a time: steadier on studio Wi-Fi than several big uploads side by side.
    for (const [index, file] of videos.entries()) {
      const key = rows[index].key
      try {
        const reading = await readClipInBrowser(file)
        if (reading.durationSeconds && reading.durationSeconds > MAX_CLIP_SECONDS) {
          throw new DirectUploadError(`Clips can be up to ${MAX_CLIP_SECONDS / 60} minutes long. Trim this one, or upload it in parts.`)
        }
        setUpload(key, { step: "uploading" })
        const uploaded = await uploadFileDirect(file, { folder: ADS_CLIP_FOLDER, visibility: "private", onProgress: (fraction) => setUpload(key, { fraction }) })
        setUpload(key, { step: "filing", fraction: 1 })
        const response = await fetch("/api/studio/ads/clips", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path: uploaded.path,
            fileName: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            durationSeconds: reading.durationSeconds,
            width: reading.width,
            height: reading.height,
            poster: reading.poster,
            frames: reading.frames,
          }),
        })
        if (!response.ok) throw new DirectUploadError(await readError(response))
        const body = (await response.json()) as { clip: AdClipView }
        putClip(body.clip)
        setUpload(key, null)
        void follow(body.clip.id)
      } catch (error) {
        setUpload(key, { step: "failed", error: error instanceof DirectUploadError ? error.message : "This clip didn't upload. Please try it again." })
      }
    }
  }

  const play = async (clip: AdClipView) => {
    setPlaying({ title: clip.title, url: null })
    const response = await fetch(`/api/studio/ads/clips/${clip.id}/play`).catch(() => null)
    if (!response?.ok) {
      setPlaying({ title: clip.title, url: null, error: response ? await readError(response) : "That clip can't be played right now." })
      return
    }
    const body = (await response.json()) as { url: string }
    setPlaying({ title: clip.title, url: body.url })
  }

  const remove = async (clip: AdClipView) => {
    if (!window.confirm(`Remove "${clip.title}" from the library? The video file is deleted too.`)) return
    const response = await fetch(`/api/studio/ads/clips/${clip.id}`, { method: "DELETE" }).catch(() => null)
    if (!response?.ok && response?.status !== 404) {
      setNotice(response ? await readError(response) : "That clip couldn't be removed. Please try again.")
      return
    }
    onClipsChange((current) => current.filter((entry) => entry.id !== clip.id))
  }

  const ready = clips.filter((clip) => clip.status === "READY").length

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Clip library</h2>
          <p className="text-sm text-gray-500">
            {clips.length ? `${clips.length} ${clips.length === 1 ? "clip" : "clips"}, ${ready} ready to use.` : "Raw footage from your phone: classes, the studio, you talking to camera."}
          </p>
        </div>
        <Button type="button" onClick={() => fileInput.current?.click()} disabled={!setup.storageReady}>
          <Upload className="mr-2 h-4 w-4" />
          Add clips
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept={VIDEO_TYPES.join(",")}
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ""
            if (files.length) void addFiles(files)
          }}
        />
      </div>

      {notice ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{notice}</p> : null}

      {uploads.length ? (
        <ul className="space-y-2">
          {uploads.map((row) => (
            <li key={row.key} className="rounded-xl border border-gray-200 bg-white p-3">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium text-gray-900">{row.name}</span>
                {row.step === "failed" ? (
                  <button type="button" className="shrink-0 text-xs text-gray-500 underline" onClick={() => setUpload(row.key, null)}>
                    Dismiss
                  </button>
                ) : (
                  <span className="shrink-0 text-xs text-gray-500">
                    {row.step === "reading" ? "Getting ready" : row.step === "filing" ? "Saving" : `${Math.round(row.fraction * 100)}%`}
                  </span>
                )}
              </div>
              {row.step === "failed" ? (
                <p className="mt-1 text-sm text-amber-800">{row.error}</p>
              ) : (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100">
                  <div className="h-full rounded-full bg-gray-900 transition-all" style={{ width: `${Math.max(4, Math.round(row.fraction * 100))}%` }} />
                </div>
              )}
            </li>
          ))}
          <li className="text-xs text-gray-500">Keep this page open while clips upload.</li>
        </ul>
      ) : null}

      {clips.length ? (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {clips.map((clip) => (
            <ClipCard key={clip.id} clip={clip} onPlay={() => void play(clip)} onRemove={() => void remove(clip)} onRetry={() => void follow(clip.id)} />
          ))}
        </ul>
      ) : uploads.length ? null : (
        <div
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            const files = Array.from(event.dataTransfer.files ?? [])
            if (files.length) void addFiles(files)
          }}
          className={dragging ? "rounded-xl ring-2 ring-gray-900" : undefined}
        >
          <EmptyState
            variant="card"
            icon={<Film className="h-6 w-6 text-gray-400" />}
            title="No clips yet"
            description="Add a handful of short clips to start. Each one is looked at once: what's in it, what's said, and where its best moments are."
            action={
              <Button type="button" onClick={() => fileInput.current?.click()} disabled={!setup.storageReady}>
                Add clips
              </Button>
            }
          />
        </div>
      )}

      <Dialog open={playing !== null} onOpenChange={(open) => (open ? null : setPlaying(null))}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{playing?.title}</DialogTitle>
          </DialogHeader>
          {playing?.error ? (
            <p className="text-sm text-amber-800">{playing.error}</p>
          ) : playing?.url ? (
            <video src={playing.url} controls autoPlay playsInline className="max-h-[70vh] w-full rounded-lg bg-black" />
          ) : (
            <p className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading the clip
            </p>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

"use client"

import { use, useCallback, useEffect, useRef, useState, type ChangeEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { UploadProgress, type UploadProgressState } from "@/components/ui/upload-progress"
import { WatchShareBar } from "@/components/vault/vault-watching-panel"
import { DirectUploadError, uploadFileDirect } from "@/lib/direct-upload"
import { ArrowDown, ArrowLeft, ArrowUp, Copy, Edit, Eye, Loader2, Play, Plus, Trash2, Upload } from "lucide-react"
import { friendlyErrorMessage } from "@/lib/plain-words"

type OwnerVideo = {
  id: string
  title: string
  description: string | null
  videoUrl: string | null
  durationSeconds: number | null
  isFree: boolean
  isVisible: boolean
  people: number
  finished: number
  averagePercent: number | null
  smallerCopy?: "making" | "ready" | "failed" | null
}

const SMALLER_COPY_LABEL = {
  making: "Making smaller copy",
  ready: "Smaller copy ready",
  failed: "Original plays (smaller copy failed)",
} as const

type OwnerFolder = {
  id: string
  slug: string
  title: string
  description: string | null
  thumbnailUrl: string | null
  isPublished: boolean
  forMembers: boolean
  isLegacyPaidCourse: boolean
  includeInSubscription: boolean
  videoCount: number
  freeCount: number
  paidCount: number
  people: number
}

type VideoForm = {
  id: string | null
  title: string
  description: string
  videoUrl: string
  durationSeconds: number | null
  isFree: boolean
  isVisible: boolean
}

const EMPTY_VIDEO: VideoForm = { id: null, title: "", description: "", videoUrl: "", durationSeconds: null, isFree: true, isVisible: true }

function formatDuration(seconds: number | null) {
  if (!seconds) return null
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `${minutes}:${String(rest).padStart(2, "0")}`
}

const VIDEO_DURATION_TIMEOUT_MS = 20_000

/**
 * The length of a chosen video file, read in the browser so members see it before anyone plays it.
 * Nice to have only: it gives up after 20 seconds, because some browsers (Safari with big iPhone
 * .mov files) never report the length of a video that isn't on the page. Reformed, 9 Nov 2026.
 */
function readVideoDuration(file: File, timeoutMs = VIDEO_DURATION_TIMEOUT_MS): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement("video")
    video.preload = "metadata"
    video.muted = true
    video.playsInline = true
    // Safari loads metadata more reliably for an element that is in the document.
    video.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-10px;top:-10px"
    let finished = false
    const done = (value: number | null) => {
      if (finished) return
      finished = true
      window.clearTimeout(timer)
      video.removeAttribute("src")
      video.load()
      video.remove()
      URL.revokeObjectURL(url)
      resolve(value)
    }
    const timer = window.setTimeout(() => done(null), timeoutMs)
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : null)
    video.onerror = () => done(null)
    document.body.appendChild(video)
    video.src = url
  })
}

function titleFromFileName(name: string) {
  const base = name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim()
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : ""
}

function embedUrlFor(videoUrl: string) {
  const youtube = videoUrl.match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([A-Za-z0-9_-]{6,20})/)
  if (/youtu/.test(videoUrl) && youtube) return `https://www.youtube-nocookie.com/embed/${youtube[1]}`
  const vimeo = videoUrl.match(/vimeo\.com\/(?:video\/)?(\d{5,})/)
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}`
  return null
}

export default function VaultFolderEditorPage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId: folderId } = use(params)
  const router = useRouter()
  const { data: session } = useSession()
  const isDemoSession = session?.user?.isDemoSession === true

  const [folder, setFolder] = useState<OwnerFolder | null>(null)
  const [videos, setVideos] = useState<OwnerVideo[]>([])
  const [studioSubdomain, setStudioSubdomain] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [videoForm, setVideoForm] = useState<VideoForm | null>(null)
  const [savingVideo, setSavingVideo] = useState(false)
  const [videoError, setVideoError] = useState<string | null>(null)
  const [upload, setUpload] = useState<UploadProgressState | null>(null)
  const uploadAbortRef = useRef<AbortController | null>(null)
  const videoInputRef = useRef<HTMLInputElement | null>(null)

  const [folderForm, setFolderForm] = useState<{ title: string; description: string; thumbnailUrl: string } | null>(null)
  const [savingFolder, setSavingFolder] = useState(false)
  const [folderError, setFolderError] = useState<string | null>(null)
  const [uploadingCover, setUploadingCover] = useState(false)
  const coverInputRef = useRef<HTMLInputElement | null>(null)

  const [previewVideo, setPreviewVideo] = useState<OwnerVideo | null>(null)

  const load = useCallback(async () => {
    const res = await fetch(`/api/vault/folders/${folderId}`, { cache: "no-store" })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.folder) {
      setLoadError(res.status === 404 ? "This folder doesn't exist any more." : data?.error || "The folder couldn't load. Please refresh.")
      return
    }
    setFolder(data.folder)
    setVideos(data.videos || [])
    setStudioSubdomain(data.studioSubdomain ?? null)
  }, [folderId])

  useEffect(() => {
    void load()
  }, [load])

  function blockDemo() {
    if (!isDemoSession) return false
    alert("Demo account is read-only.")
    return true
  }

  async function patchFolder(body: Record<string, unknown>) {
    const res = await fetch(`/api/vault/folders/${folderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) throw new Error(data?.error || "The change wasn't saved. Please try again.")
  }

  async function togglePublished(next: boolean) {
    if (blockDemo() || !folder) return
    setFolder({ ...folder, isPublished: next })
    try {
      await patchFolder({ isPublished: next })
    } catch (error) {
      setFolder({ ...folder })
      setNotice(friendlyErrorMessage(error, "The change wasn't saved."))
    }
  }

  async function onCoverChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file || !folderForm) return
    setUploadingCover(true)
    setFolderError(null)
    try {
      const data = await uploadFileDirect(file, { type: "thumbnail", folder: `vault/${folderId}/thumbnail` })
      setFolderForm((current) => (current ? { ...current, thumbnailUrl: data.url } : current))
    } catch (error) {
      setFolderError(friendlyErrorMessage(error, "The picture didn't upload. Please try again."))
    } finally {
      setUploadingCover(false)
    }
  }

  async function saveFolder() {
    if (blockDemo() || !folderForm) return
    setSavingFolder(true)
    setFolderError(null)
    try {
      await patchFolder(folderForm)
      setFolderForm(null)
      await load()
    } catch (error) {
      setFolderError(friendlyErrorMessage(error, "The change wasn't saved."))
    } finally {
      setSavingFolder(false)
    }
  }

  async function deleteFolder() {
    if (blockDemo() || !folder) return
    if (!confirm(`Delete "${folder.title}"? Its videos and everyone's watch history go too.`)) return
    const res = await fetch(`/api/vault/folders/${folderId}`, { method: "DELETE" })
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      setFolderError(data?.error || "The folder wasn't deleted.")
      return
    }
    router.push("/studio/vault")
  }

  function openNewVideo() {
    if (blockDemo()) return
    setVideoError(null)
    setUpload(null)
    setVideoForm({ ...EMPTY_VIDEO })
  }

  function openEditVideo(video: OwnerVideo) {
    if (blockDemo()) return
    setVideoError(null)
    setUpload(null)
    setVideoForm({
      id: video.id,
      title: video.title,
      description: video.description || "",
      videoUrl: video.videoUrl || "",
      durationSeconds: video.durationSeconds,
      isFree: video.isFree,
      isVisible: video.isVisible,
    })
  }

  function closeVideoForm() {
    uploadAbortRef.current?.abort()
    uploadAbortRef.current = null
    setVideoForm(null)
    setUpload(null)
  }

  async function onVideoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    setVideoError(null)
    const controller = new AbortController()
    uploadAbortRef.current = controller
    const startedAt = Date.now()
    const uploadState = { fileName: file.name, totalBytes: file.size, startedAt }
    setUpload({ ...uploadState, progress: 0 })
    const durationPromise = readVideoDuration(file)
    setVideoForm((current) => (current && !current.title ? { ...current, title: titleFromFileName(file.name) } : current))
    try {
      const data = await uploadFileDirect(file, {
        type: "video",
        folder: `vault/${folderId}/lessons`,
        visibility: "private",
        signal: controller.signal,
        // "Uploaded" (and the Add button) only once the video's address is in the form below.
        onProgress: (progress) => setUpload({ ...uploadState, progress: Math.min(progress, 0.99), updatedAt: Date.now() }),
      })
      // The video is in storage: it can be added straight away. Its length fills in when known.
      setVideoForm((current) => (current ? { ...current, videoUrl: data.url, durationSeconds: null } : current))
      setUpload({ ...uploadState, progress: 1 })
      void durationPromise.then((durationSeconds) => {
        if (!durationSeconds) return
        setVideoForm((current) => (current && current.videoUrl === data.url ? { ...current, durationSeconds } : current))
      })
    } catch (error) {
      const message = error instanceof DirectUploadError ? error.message : friendlyErrorMessage(error, "The video didn't upload. Please try again.")
      setUpload({ fileName: file.name, progress: 0, error: message })
    } finally {
      uploadAbortRef.current = null
    }
  }

  async function saveVideo() {
    if (blockDemo() || !videoForm) return
    if (!videoForm.title.trim()) {
      setVideoError("Give the video a title.")
      return
    }
    if (!videoForm.videoUrl) {
      setVideoError(upload && !upload.error ? "The video is still uploading. Add it once the bar says Uploaded." : "Choose the video file first.")
      return
    }
    setSavingVideo(true)
    setVideoError(null)
    const body = {
      title: videoForm.title,
      description: videoForm.description,
      videoUrl: videoForm.videoUrl,
      durationSeconds: videoForm.durationSeconds,
      isFree: videoForm.isFree,
      isVisible: videoForm.isVisible,
    }
    try {
      const res = await fetch(videoForm.id ? `/api/vault/folders/${folderId}/videos/${videoForm.id}` : `/api/vault/folders/${folderId}/videos`, {
        method: videoForm.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "The video wasn't saved. Please try again.")
      setVideoForm(null)
      setUpload(null)
      await load()
    } catch (error) {
      setVideoError(friendlyErrorMessage(error, "The video wasn't saved."))
    } finally {
      setSavingVideo(false)
    }
  }

  async function patchVideo(video: OwnerVideo, body: Record<string, unknown>) {
    if (blockDemo()) return
    const res = await fetch(`/api/vault/folders/${folderId}/videos/${video.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) setNotice(data?.error || "The change wasn't saved.")
    await load()
  }

  async function deleteVideo(video: OwnerVideo) {
    if (blockDemo()) return
    if (!confirm(`Delete "${video.title}"? Everyone's progress on it goes too.`)) return
    const res = await fetch(`/api/vault/folders/${folderId}/videos/${video.id}`, { method: "DELETE" })
    if (!res.ok) setNotice("The video wasn't deleted. Please try again.")
    await load()
  }

  async function move(index: number, direction: -1 | 1) {
    if (blockDemo()) return
    const target = index + direction
    if (target < 0 || target >= videos.length) return
    const next = [...videos]
    ;[next[index], next[target]] = [next[target], next[index]]
    setVideos(next)
    const res = await fetch(`/api/vault/folders/${folderId}/videos`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: next.map((video) => video.id) }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      setNotice(data?.error || "The new order wasn't saved.")
      await load()
    }
  }

  async function copyLink(video: OwnerVideo) {
    if (!studioSubdomain) return
    const link = `${window.location.origin}/${studioSubdomain}/vault/watch/${video.id}`
    try {
      await navigator.clipboard.writeText(link)
      setNotice(`Link copied: ${link}`)
    } catch {
      setNotice(link)
    }
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-gray-700">{loadError}</p>
        <Button asChild variant="outline">
          <Link href="/studio/vault">Back to the Vault</Link>
        </Button>
      </div>
    )
  }

  if (!folder) {
    return (
      <div className="flex h-[calc(100vh-4rem)] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  const previewEmbed = previewVideo?.videoUrl ? embedUrlFor(previewVideo.videoUrl) : null

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <Link href="/studio/vault" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900">
        <ArrowLeft className="h-4 w-4" />
        The Vault
      </Link>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 gap-4">
          <div
            className="hidden h-20 w-32 shrink-0 rounded-lg bg-cover bg-center sm:block"
            style={folder.thumbnailUrl ? { backgroundImage: `url(${JSON.stringify(folder.thumbnailUrl)})` } : { background: "linear-gradient(135deg, #7c3aed, #1f2937)" }}
          />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-gray-900">{folder.title}</h1>
            {folder.description ? <p className="mt-1 max-w-2xl text-gray-600">{folder.description}</p> : null}
            <p className="mt-1 text-sm text-gray-500">
              {folder.videoCount} {folder.videoCount === 1 ? "video" : "videos"} · {folder.freeCount} free · {folder.paidCount} paid ·{" "}
              {folder.people === 1 ? "1 person watched" : `${folder.people} people watched`}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm">
            <Switch checked={folder.isPublished} onCheckedChange={togglePublished} disabled={isDemoSession} />
            {folder.isPublished ? "Showing to members" : "Hidden from members"}
          </label>
          <Button
            variant="outline"
            onClick={() => {
              if (blockDemo()) return
              setFolderError(null)
              setFolderForm({ title: folder.title, description: folder.description || "", thumbnailUrl: folder.thumbnailUrl || "" })
            }}
          >
            <Edit className="mr-2 h-4 w-4" />
            Edit folder
          </Button>
          <Button onClick={openNewVideo} disabled={isDemoSession} className="bg-violet-600 hover:bg-violet-700">
            <Plus className="mr-2 h-4 w-4" />
            Add video
          </Button>
        </div>
      </div>

      {folder.isLegacyPaidCourse ? (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          This is an older paid course: members buy it on its own page, so its videos stay locked until they do.
        </div>
      ) : null}
      {!folder.forMembers ? (
        <div className="mb-4 rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-600">
          This folder was made for teachers or studio owners, so members don&apos;t see it.
        </div>
      ) : null}
      {folder.paidCount > 0 && !folder.includeInSubscription ? (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          The Vault subscription doesn&apos;t cover this folder, so nobody can watch its paid videos. Turn it on under The Vault → Subscription.
        </div>
      ) : null}
      {notice ? (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-lg border bg-white p-3 text-sm text-gray-700">
          <span className="break-all">{notice}</span>
          <button type="button" className="shrink-0 text-gray-400 hover:text-gray-600" onClick={() => setNotice(null)}>
            Close
          </button>
        </div>
      ) : null}

      <Card className="border-0 shadow-sm">
        <CardContent className="overflow-x-auto p-0">
          {videos.length === 0 ? (
            <div className="py-12 text-center">
              <Play className="mx-auto mb-3 h-10 w-10 text-gray-300" />
              <p className="mb-4 text-gray-600">No videos in this folder yet.</p>
              <Button onClick={openNewVideo} disabled={isDemoSession} className="bg-violet-600 hover:bg-violet-700">
                <Plus className="mr-2 h-4 w-4" />
                Add video
              </Button>
            </div>
          ) : (
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                  <th className="w-16 px-3 py-3 font-medium">Order</th>
                  <th className="px-3 py-3 font-medium">Video</th>
                  <th className="px-3 py-3 font-medium">Who can watch</th>
                  <th className="px-3 py-3 font-medium">People</th>
                  <th className="px-3 py-3 font-medium">To the end</th>
                  <th className="px-3 py-3 font-medium">Average watched</th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {videos.map((video, index) => (
                  <tr key={video.id} className="border-b last:border-0">
                    <td className="px-3 py-3">
                      <div className="flex flex-col">
                        <button type="button" aria-label="Move up" disabled={index === 0 || isDemoSession} onClick={() => move(index, -1)} className="text-gray-400 hover:text-gray-700 disabled:opacity-30">
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button type="button" aria-label="Move down" disabled={index === videos.length - 1 || isDemoSession} onClick={() => move(index, 1)} className="text-gray-400 hover:text-gray-700 disabled:opacity-30">
                          <ArrowDown className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className="block font-medium text-gray-900">{video.title}</span>
                      <span className="block text-xs text-gray-500">
                        {[formatDuration(video.durationSeconds), video.isVisible ? null : "Hidden", video.smallerCopy ? SMALLER_COPY_LABEL[video.smallerCopy] : null].filter(Boolean).join(" · ") || "–"}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="inline-flex rounded-lg border bg-white p-0.5 text-xs font-medium">
                        <button
                          type="button"
                          disabled={isDemoSession}
                          onClick={() => !video.isFree && patchVideo(video, { isFree: true })}
                          className={`rounded-md px-2.5 py-1 ${video.isFree ? "bg-green-100 text-green-800" : "text-gray-500 hover:text-gray-800"}`}
                        >
                          Free
                        </button>
                        <button
                          type="button"
                          disabled={isDemoSession}
                          onClick={() => video.isFree && patchVideo(video, { isFree: false })}
                          className={`rounded-md px-2.5 py-1 ${!video.isFree ? "bg-amber-100 text-amber-800" : "text-gray-500 hover:text-gray-800"}`}
                        >
                          Paid
                        </button>
                      </div>
                    </td>
                    <td className="px-3 py-3 tabular-nums">{video.people}</td>
                    <td className="px-3 py-3 tabular-nums">{video.finished}</td>
                    <td className="px-3 py-3">{video.averagePercent == null ? <span className="text-gray-400">–</span> : <WatchShareBar percent={video.averagePercent} />}</td>
                    <td className="px-3 py-3">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" aria-label="Preview" onClick={() => setPreviewVideo(video)}>
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" aria-label="Copy link for emails and posts" onClick={() => copyLink(video)}>
                          <Copy className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" aria-label="Edit" onClick={() => openEditVideo(video)}>
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" aria-label="Delete" onClick={() => deleteVideo(video)}>
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
      <p className="mt-3 text-xs text-gray-500">
        Free: anyone with an account at the studio. Paid: Vault subscribers only; everyone else sees a lock. A video ticks itself off once
        someone watches 90% of it.
      </p>

      {/* Add or edit a video */}
      <Dialog open={Boolean(videoForm)} onOpenChange={(open) => (open ? null : closeVideoForm())}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{videoForm?.id ? "Edit video" : "Add a video"}</DialogTitle>
          </DialogHeader>
          {videoForm ? (
            <div className="space-y-4">
              <div className="flex flex-col items-start gap-2">
                <Label>Video file</Label>
                {upload ? (
                  <div className="w-full">
                    <UploadProgress {...upload} />
                  </div>
                ) : null}
                {upload?.error ? <p className="text-sm text-red-600">{upload.error}</p> : null}
                {!upload && videoForm.videoUrl ? <p className="text-sm text-gray-600">Video uploaded{videoForm.durationSeconds ? ` · ${formatDuration(videoForm.durationSeconds)}` : ""}</p> : null}
                <Button type="button" variant="outline" onClick={() => videoInputRef.current?.click()} disabled={Boolean(upload && !upload.error && upload.progress < 1)}>
                  <Upload className="mr-2 h-4 w-4" />
                  {videoForm.videoUrl ? "Replace video file" : "Choose video file"}
                </Button>
                <input ref={videoInputRef} type="file" accept="video/mp4,video/quicktime,video/webm" className="hidden" onChange={onVideoFileChange} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="vault-video-title">Title</Label>
                <Input id="vault-video-title" value={videoForm.title} onChange={(e) => { const title = e.target.value; setVideoForm((current) => (current ? { ...current, title } : current)) }} placeholder="e.g. Sore back reset" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="vault-video-description">Description (optional)</Label>
                <Textarea id="vault-video-description" rows={3} value={videoForm.description} onChange={(e) => { const description = e.target.value; setVideoForm((current) => (current ? { ...current, description } : current)) }} />
              </div>
              <div className="space-y-2">
                <Label>Who can watch</Label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {[
                    { value: true, title: "Free", text: "Anyone with an account at the studio" },
                    { value: false, title: "Paid", text: "Vault subscribers only. Others see a lock" },
                  ].map((option) => (
                    <button
                      key={option.title}
                      type="button"
                      onClick={() => setVideoForm((current) => (current ? { ...current, isFree: option.value } : current))}
                      className={`rounded-lg border p-3 text-left ${videoForm.isFree === option.value ? "border-violet-600 bg-violet-50" : "border-gray-200 hover:border-gray-300"}`}
                    >
                      <span className="block text-sm font-semibold text-gray-900">{option.title}</span>
                      <span className="block text-xs text-gray-600">{option.text}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 rounded-lg bg-gray-50 p-3">
                <div>
                  <p className="text-sm font-medium text-gray-900">Show to members</p>
                  <p className="text-xs text-gray-500">Turn off to keep it hidden for now.</p>
                </div>
                <Switch checked={videoForm.isVisible} onCheckedChange={(v) => setVideoForm((current) => (current ? { ...current, isVisible: v } : current))} />
              </div>
              {videoError ? <p className="text-sm text-red-600">{videoError}</p> : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={closeVideoForm}>Cancel</Button>
            <Button onClick={saveVideo} disabled={savingVideo || Boolean(upload && !upload.error && upload.progress < 1)} className="bg-violet-600 hover:bg-violet-700">
              {savingVideo ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {videoForm?.id ? "Save video" : "Add video"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit folder */}
      <Dialog open={Boolean(folderForm)} onOpenChange={(open) => (open ? null : setFolderForm(null))}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit folder</DialogTitle>
          </DialogHeader>
          {folderForm ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="vault-folder-edit-title">Name</Label>
                <Input id="vault-folder-edit-title" value={folderForm.title} onChange={(e) => setFolderForm({ ...folderForm, title: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="vault-folder-edit-description">Short description</Label>
                <Textarea id="vault-folder-edit-description" rows={3} value={folderForm.description} onChange={(e) => setFolderForm({ ...folderForm, description: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Cover picture</Label>
                <div className="flex items-center gap-3">
                  {folderForm.thumbnailUrl ? (
                    <div className="h-14 w-24 shrink-0 rounded-md bg-cover bg-center" style={{ backgroundImage: `url(${JSON.stringify(folderForm.thumbnailUrl)})` }} />
                  ) : null}
                  <Button type="button" variant="outline" onClick={() => coverInputRef.current?.click()} disabled={uploadingCover}>
                    {uploadingCover ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    {folderForm.thumbnailUrl ? "Change picture" : "Upload picture"}
                  </Button>
                  {folderForm.thumbnailUrl ? (
                    <Button type="button" variant="ghost" onClick={() => setFolderForm({ ...folderForm, thumbnailUrl: "" })}>
                      Remove
                    </Button>
                  ) : null}
                  <input ref={coverInputRef} type="file" accept="image/*" className="hidden" onChange={onCoverChange} />
                </div>
              </div>
              {folderError ? <p className="text-sm text-red-600">{folderError}</p> : null}
            </div>
          ) : null}
          <DialogFooter className="sm:justify-between">
            <Button variant="ghost" className="text-red-600 hover:text-red-700" onClick={deleteFolder}>
              <Trash2 className="mr-2 h-4 w-4" />
              Delete folder
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setFolderForm(null)}>Cancel</Button>
              <Button onClick={saveFolder} disabled={savingFolder || uploadingCover} className="bg-violet-600 hover:bg-violet-700">
                {savingFolder ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Save
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview */}
      <Dialog open={Boolean(previewVideo)} onOpenChange={(open) => (open ? null : setPreviewVideo(null))}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{previewVideo?.title}</DialogTitle>
          </DialogHeader>
          <div className="aspect-video w-full overflow-hidden rounded-lg bg-black">
            {previewVideo?.videoUrl ? (
              previewEmbed ? (
                <iframe src={previewEmbed} title={previewVideo.title} className="h-full w-full" allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
              ) : (
                <video
                  src={previewVideo.videoUrl}
                  controls
                  playsInline
                  className="h-full w-full"
                  onLoadedMetadata={(event) => {
                    const seconds = Math.round(event.currentTarget.duration)
                    if (!previewVideo.durationSeconds && !isDemoSession && Number.isFinite(seconds) && seconds > 0) {
                      void patchVideo(previewVideo, { durationSeconds: seconds })
                    }
                  }}
                />
              )
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

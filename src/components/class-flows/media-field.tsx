"use client"

import { useRef, useState, type DragEvent } from "react"
import { CheckCircle2, FileText, ImageIcon, Link as LinkIcon, Loader2, UploadCloud, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { UploadProgress, type UploadProgressState } from "@/components/ui/upload-progress"
import { cn } from "@/lib/utils"
import { isUploadedAsset } from "./media"

type Mode = "upload" | "link"

function firstFile(event: DragEvent<HTMLElement>) {
  return event.dataTransfer?.files?.[0] ?? null
}

/** Upload a file or paste a link | two tabs above the field. */
function ModeSwitch({ mode, onModeChange, linkLabel }: { mode: Mode; onModeChange: (mode: Mode) => void; linkLabel: string }) {
  return (
    <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-sm" role="tablist">
      {(
        [
          { value: "upload", label: "Upload", Icon: UploadCloud },
          { value: "link", label: linkLabel, Icon: LinkIcon },
        ] as const
      ).map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={mode === value}
          onClick={() => onModeChange(value)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition",
            mode === value ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-800"
          )}
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
        </button>
      ))}
    </div>
  )
}

/**
 * Video or PDF for a class flow: a drop zone (or the phone camera for videos), a progress bar
 * while it goes up, or a pasted link. The page does the actual upload in `onFile`.
 */
export function ClassFlowMediaField({
  kind,
  value,
  mode,
  onModeChange,
  uploading,
  progress,
  onFile,
  onChange,
}: {
  kind: "video" | "pdf"
  value: string
  mode: Mode
  onModeChange: (mode: Mode) => void
  uploading: boolean
  progress?: UploadProgressState | null
  onFile: (file: File) => void
  onChange: (url: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const isVideo = kind === "video"
  const uploaded = isUploadedAsset(value)
  const KindIcon = isVideo ? Video : FileText

  function choose() {
    if (!uploading) inputRef.current?.click()
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label>{isVideo ? "Video" : "PDF document"}</Label>
        <ModeSwitch mode={mode} onModeChange={onModeChange} linkLabel={isVideo ? "YouTube or Vimeo link" : "Link"} />
      </div>

      {mode === "upload" ? (
        <div>
          {isVideo ? (
            <input ref={inputRef} type="file" accept="video/*" onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file) onFile(file)
            }} className="hidden" />
          ) : (
            <input ref={inputRef} type="file" accept="application/pdf" onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (file) onFile(file)
            }} className="hidden" />
          )}

          {uploaded && !uploading ? (
            <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white text-emerald-600 shadow-sm ring-1 ring-emerald-100">
                <CheckCircle2 className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-emerald-900">{isVideo ? "Video uploaded" : "PDF uploaded"}</p>
                <p className="text-xs text-emerald-700">It is saved with this class flow when you press Save.</p>
              </div>
              <Button type="button" size="sm" variant="outline" className="bg-white" onClick={choose}>
                Replace
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 w-8 p-0 text-gray-500"
                aria-label={isVideo ? "Remove video" : "Remove PDF"}
                onClick={() => onChange("")}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ) : uploading && progress ? (
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-medium text-gray-900">
                <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
                {isVideo ? "Uploading your video" : "Uploading your PDF"}
              </div>
              <UploadProgress {...progress} />
            </div>
          ) : (
            <>
              {progress?.error ? (
                <div className="mb-3 rounded-xl border border-red-200 bg-red-50/60 p-3">
                  <UploadProgress {...progress} />
                  <p className="mt-1 text-xs text-red-700">Choose the file again to retry.</p>
                </div>
              ) : null}
              <button
                type="button"
                onClick={choose}
                disabled={uploading}
                onDragOver={(event) => {
                  event.preventDefault()
                  if (!dragging) setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragging(false)
                  const file = firstFile(event)
                  if (file) onFile(file)
                }}
                className={cn(
                  "flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-7 text-center transition",
                  dragging ? "border-violet-500 bg-violet-50" : "border-gray-200 bg-gray-50/60 hover:border-gray-300 hover:bg-gray-50",
                  uploading && "cursor-wait opacity-70"
                )}
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-gray-600 shadow-sm ring-1 ring-black/5">
                  {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <KindIcon className="h-5 w-5" strokeWidth={1.75} />}
                </span>
                <span className="text-sm font-medium text-gray-900">
                  {uploading
                    ? "Uploading..."
                    : isVideo
                      ? "Drop a video here, or choose one"
                      : "Drop a PDF here, or choose one"}
                </span>
                <span className="text-xs text-gray-500">
                  {isVideo ? "MP4 or MOV. On a phone you can film it now." : "PDF files"}
                </span>
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="relative">
          <LinkIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input
            value={value}
            onChange={(event) => onChange(event.target.value)}
            className="pl-9"
            placeholder={isVideo ? "https://youtube.com/watch?v=... or a Vimeo link" : "https://... (link to the PDF)"}
          />
        </div>
      )}
    </div>
  )
}

/** Optional cover picture: a small 16:9 preview, upload, or paste a link. */
export function ClassFlowThumbnailField({
  value,
  uploading,
  onFile,
  onChange,
}: {
  value: string
  uploading: boolean
  onFile: (file: File) => void
  onChange: (url: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const showImage = Boolean(value) && failed !== value

  return (
    <div className="space-y-2.5">
      <div>
        <Label>Cover picture</Label>
        <p className="mt-0.5 text-xs text-gray-500">Optional. Without one we use a still from the video.</p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) onFile(file)
        }}
        className="hidden"
      />
      <div className="flex items-start gap-3">
        <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-gray-50 sm:w-40">
          {showImage ? (
            <img src={value} alt="" className="h-full w-full object-cover" onError={() => setFailed(value)} />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-gray-400">
              {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImageIcon className="h-5 w-5" strokeWidth={1.75} />}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UploadCloud className="mr-2 h-4 w-4" />}
              {value ? "Change picture" : "Upload picture"}
            </Button>
            {value ? (
              <Button type="button" variant="ghost" size="sm" className="text-gray-500" onClick={() => onChange("")}>
                Remove
              </Button>
            ) : null}
          </div>
          <Input
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="Or paste a picture link"
            className="h-9 text-sm"
          />
        </div>
      </div>
    </div>
  )
}

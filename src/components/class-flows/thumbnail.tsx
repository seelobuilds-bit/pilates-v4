"use client"

import { useEffect, useRef, useState, type CSSProperties } from "react"
import { CheckCircle2, FileText, ListChecks, Newspaper, Play, Star } from "lucide-react"
import { cn } from "@/lib/utils"
import { safeCategoryColor } from "./category-icon"
import { CONTENT_TYPE_LABEL, formatMinutes, type ClassFlowContentType } from "./labels"
import { stillFrameSource, youTubeVideoId } from "./media"

export type ThumbnailContent = {
  type: ClassFlowContentType
  title: string
  videoUrl: string | null
  thumbnailUrl: string | null
  playbackVideoUrl?: string | null
  duration: number | null
}

const TYPE_ICON = { VIDEO: Play, PDF: FileText, ARTICLE: Newspaper, QUIZ: ListChecks } as const

/** Loads a video still only once the card scrolls into view. */
function useInView<T extends Element>() {
  const ref = useRef<T | null>(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node || inView) return
    if (typeof IntersectionObserver === "undefined") {
      setInView(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true)
          observer.disconnect()
        }
      },
      { rootMargin: "200px" }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [inView])
  return { ref, inView }
}

/**
 * 16:9 picture for a class flow: the chosen thumbnail, else the YouTube still, else a frame
 * from the uploaded video, else a calm tile in the category colour.
 */
export function ClassFlowThumbnail({
  content,
  categoryColor,
  featured = false,
  completed = false,
  draft = false,
  className,
}: {
  content: ThumbnailContent
  categoryColor?: string | null
  featured?: boolean
  completed?: boolean
  draft?: boolean
  className?: string
}) {
  const { ref, inView } = useInView<HTMLDivElement>()
  const [imageFailed, setImageFailed] = useState(false)
  const [frameFailed, setFrameFailed] = useState(false)
  const [frameReady, setFrameReady] = useState(false)

  const youTubeId = content.type === "VIDEO" ? youTubeVideoId(content.videoUrl) : null
  const imageSource = !imageFailed
    ? content.thumbnailUrl || (youTubeId ? `https://img.youtube.com/vi/${youTubeId}/hqdefault.jpg` : null)
    : null
  const frameSource =
    !imageSource && !frameFailed && content.type === "VIDEO"
      ? stillFrameSource(content.playbackVideoUrl || content.videoUrl)
      : null

  const hex = safeCategoryColor(categoryColor)
  const tileStyle: CSSProperties | undefined = hex
    ? { backgroundImage: `linear-gradient(135deg, ${hex}26 0%, ${hex}0d 100%)`, color: hex }
    : undefined
  const TypeIcon = TYPE_ICON[content.type] ?? Play
  const duration = formatMinutes(content.duration)
  const showTile = !imageSource && !(frameSource && frameReady)

  return (
    <div ref={ref} className={cn("relative aspect-video w-full overflow-hidden bg-gray-100", className)}>
      {showTile ? (
        <div
          style={tileStyle}
          className={cn(
            "absolute inset-0 flex items-center justify-center",
            !hex && "bg-gradient-to-br from-violet-100 to-violet-50 text-violet-600"
          )}
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/80 shadow-sm ring-1 ring-black/5">
            <TypeIcon className={cn("h-5 w-5", content.type === "VIDEO" && "ml-0.5")} strokeWidth={1.75} />
          </span>
        </div>
      ) : null}

      {imageSource ? (
        <img
          src={imageSource}
          alt=""
          loading="lazy"
          onError={() => setImageFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}

      {frameSource && inView ? (
        <video
          src={frameSource}
          muted
          playsInline
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
          onLoadedData={() => setFrameReady(true)}
          onError={() => setFrameFailed(true)}
          className={cn(
            "pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity",
            frameReady ? "opacity-100" : "opacity-0"
          )}
        />
      ) : null}

      {content.type === "VIDEO" && !showTile ? (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white opacity-90 backdrop-blur-sm transition group-hover:scale-105 group-hover:bg-black/60">
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </span>
        </span>
      ) : null}

      <div className="pointer-events-none absolute left-2 top-2 flex flex-wrap gap-1.5">
        <span className="rounded-md bg-white/90 px-1.5 py-0.5 text-[11px] font-medium text-gray-700 shadow-sm">
          {CONTENT_TYPE_LABEL[content.type] ?? content.type}
        </span>
        {draft ? (
          <span className="rounded-md bg-gray-900/80 px-1.5 py-0.5 text-[11px] font-medium text-white">Draft</span>
        ) : null}
      </div>

      <div className="pointer-events-none absolute right-2 top-2 flex gap-1.5">
        {featured ? (
          <span className="flex items-center gap-1 rounded-md bg-white/90 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 shadow-sm">
            <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
            Featured
          </span>
        ) : null}
        {completed ? (
          <span className="flex items-center gap-1 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[11px] font-medium text-white shadow-sm">
            <CheckCircle2 className="h-3 w-3" />
            Done
          </span>
        ) : null}
      </div>

      {duration ? (
        <span className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">
          {duration}
        </span>
      ) : null}
    </div>
  )
}

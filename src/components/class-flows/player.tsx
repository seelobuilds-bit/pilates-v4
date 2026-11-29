"use client"

import { Download, ExternalLink, FileText, ListChecks } from "lucide-react"
import { Button } from "@/components/ui/button"
import { isVimeo, isYouTube, vimeoEmbedUrl, youTubeEmbedUrl } from "./media"

export type PlayerContent = {
  type: "VIDEO" | "PDF" | "ARTICLE" | "QUIZ"
  title: string
  description: string | null
  videoUrl: string | null
  pdfUrl: string | null
  playbackVideoUrl?: string | null
  playbackPdfUrl?: string | null
  articleContent?: string | null
}

/** Plays or opens a class flow: YouTube / Vimeo / uploaded video, PDF, article or quiz. */
export function ClassFlowPlayer({
  content,
  pdfAction = "open",
  showOpenLink = false,
}: {
  content: PlayerContent
  pdfAction?: "open" | "download"
  showOpenLink?: boolean
}) {
  if (content.type === "VIDEO" && content.videoUrl) {
    const fileUrl = content.playbackVideoUrl || content.videoUrl
    return (
      <div className="space-y-3">
        <div className="aspect-video overflow-hidden rounded-xl bg-black">
          {isYouTube(content.videoUrl) ? (
            <iframe
              src={youTubeEmbedUrl(content.videoUrl)}
              title={content.title}
              className="h-full w-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : isVimeo(content.videoUrl) ? (
            <iframe
              src={vimeoEmbedUrl(content.videoUrl)}
              title={content.title}
              className="h-full w-full"
              allow="autoplay; fullscreen; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <video src={fileUrl} controls playsInline preload="metadata" className="h-full w-full" />
          )}
        </div>
        {showOpenLink ? (
          <Button asChild variant="outline" size="sm">
            <a href={fileUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" />
              Open video in a new tab
            </a>
          </Button>
        ) : null}
      </div>
    )
  }

  if (content.type === "PDF" && content.pdfUrl) {
    const pdfUrl = content.playbackPdfUrl || content.pdfUrl
    return (
      <div className="flex flex-col items-center gap-4 rounded-xl border border-gray-200 bg-gray-50 px-6 py-10 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-gray-600 shadow-sm ring-1 ring-black/5">
          <FileText className="h-5 w-5" strokeWidth={1.75} />
        </span>
        <div>
          <p className="font-medium text-gray-900">PDF document</p>
          <p className="mt-1 text-sm text-gray-500">It opens in a new tab.</p>
        </div>
        <Button asChild className="bg-violet-600 hover:bg-violet-700">
          <a href={pdfUrl} target="_blank" rel="noopener noreferrer">
            {pdfAction === "download" ? <Download className="mr-2 h-4 w-4" /> : <ExternalLink className="mr-2 h-4 w-4" />}
            {pdfAction === "download" ? "Download PDF" : "Open PDF"}
          </a>
        </Button>
      </div>
    )
  }

  if (content.type === "ARTICLE") {
    const body = content.articleContent ?? content.description
    return (
      <div className="whitespace-pre-line rounded-xl border border-gray-200 bg-white p-5 text-sm leading-7 text-gray-700 sm:p-6">
        {body || "The article text will appear here."}
      </div>
    )
  }

  if (content.type === "QUIZ") {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-6 py-10 text-center">
        <ListChecks className="h-6 w-6 text-gray-500" strokeWidth={1.75} />
        <p className="text-sm text-gray-500">Quizzes can&apos;t be previewed here yet.</p>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center text-sm text-gray-500">
      No file or link has been added yet.
    </div>
  )
}

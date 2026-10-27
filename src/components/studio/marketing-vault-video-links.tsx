"use client"

import { useEffect, useState } from "react"
import { PlayCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createMarketingEmailBuilderBlock, type MarketingEmailBuilderBlock } from "@/lib/marketing-message-preview"

// Vault videos in marketing emails (26 Oct 2026), e.g. "Sore back today? Try this free stretching
// class". Each link opens the video on the member website, after the member logs in.

export type MarketingVaultVideoLink = {
  id: string
  title: string
  durationSeconds: number | null
  isFree: boolean
  folderTitle: string
  folderThumbnailUrl: string | null
  url: string
}

/** The studio's member videos, or none when the Vault is off or has no videos yet. */
export function useMarketingVaultVideoLinks() {
  const [videos, setVideos] = useState<MarketingVaultVideoLink[]>([])
  useEffect(() => {
    let cancelled = false
    void fetch("/api/vault/email-videos", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.videos)) setVideos(data.videos)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  return videos
}

function videoLabel(video: MarketingVaultVideoLink) {
  const minutes = video.durationSeconds ? Math.max(1, Math.round(video.durationSeconds / 60)) : null
  return `${video.title}${minutes ? ` · ${minutes} min` : ""}${video.isFree ? "" : " · subscribers"}`
}

/** A picture (the folder's cover, when it has one) and a Watch button for one video. */
export function buildVaultVideoEmailBlocks(video: MarketingVaultVideoLink): MarketingEmailBuilderBlock[] {
  const button = { ...createMarketingEmailBuilderBlock("button"), label: video.isFree ? "Watch free" : "Watch now", url: video.url }
  if (!video.folderThumbnailUrl) return [button]
  return [{ ...createMarketingEmailBuilderBlock("image"), imageUrl: video.folderThumbnailUrl, altText: video.title }, button]
}

export function VaultVideoLinkToolbar({
  videos,
  onInsert,
  compact = false,
  label = "Insert video link",
}: {
  videos: readonly MarketingVaultVideoLink[]
  onInsert: (video: MarketingVaultVideoLink) => void
  compact?: boolean
  label?: string
}) {
  if (videos.length === 0) return null
  return (
    <div className={`rounded-xl bg-sky-50 p-3 ${compact ? "mt-2" : ""}`}>
      <p className="mb-2 flex items-center gap-1 text-xs font-medium text-sky-900">
        <PlayCircle className="h-3.5 w-3.5" />
        {label}
      </p>
      <div className="flex flex-wrap gap-2">
        {videos.map((video) => (
          <Button
            key={video.id}
            type="button"
            variant="outline"
            size="sm"
            className="h-7 bg-white px-2 text-xs"
            title={`${video.folderTitle}: ${video.url}`}
            onClick={() => onInsert(video)}
          >
            {videoLabel(video)}
          </Button>
        ))}
      </div>
      {!compact ? (
        <p className="mt-2 text-xs text-sky-900/70">
          The link opens the video on your website. Members log in to watch, and their viewing shows under The Vault → Watching.
        </p>
      ) : null}
    </div>
  )
}

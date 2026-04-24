import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { ingestTrendingContent } from "@/lib/social/trending-ingest"
import { getSession } from "@/lib/session"

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  return request.headers.get("authorization") === `Bearer ${cronSecret}`
}

function cleanupVideoText(value: string | null) {
  if (!value) return null
  const cleaned = value
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/#[\p{L}\p{N}_]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned || null
}

function extractOpeningHook(value: string | null) {
  const cleaned = cleanupVideoText(value)
  if (!cleaned) return null
  const words = cleaned.split(/\s+/).filter(Boolean).slice(0, 18)
  if (words.length < 4) return null
  return words.join(" ")
}

async function fetchTranscriptForVideo(videoUrl: string | null) {
  const apiUrl = process.env.SOCIAL_TRANSCRIBE_API_URL
  if (!apiUrl || !videoUrl) return null

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    }
    if (process.env.SOCIAL_TRANSCRIBE_API_TOKEN) {
      headers.Authorization = `Bearer ${process.env.SOCIAL_TRANSCRIBE_API_TOKEN}`
    }
    const response = await fetch(apiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ url: videoUrl }),
    })
    if (!response.ok) return null
    const payload = await response.json() as { transcript?: string; text?: string }
    const transcript = (payload.transcript || payload.text || "").trim()
    return transcript || null
  } catch {
    return null
  }
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  try {
    if (process.env.SOCIAL_HOOKS_INGEST_FIRST === "1") {
      try {
        await ingestTrendingContent()
      } catch (ingestError) {
        console.error("Social hook cron ingest-before step failed:", ingestError)
      }
    }

    const start = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const rows = await db.trendingContent.findMany({
      where: {
        isHidden: false,
        postedAt: { gte: start },
        OR: [
          { hashtags: { has: "pilates" } },
          { caption: { contains: "pilates", mode: "insensitive" } },
          { category: { contains: "pilates", mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        platform: true,
        creatorUsername: true,
        postUrl: true,
        videoUrl: true,
        trendingScore: true,
      },
      orderBy: { trendingScore: "desc" },
      take: 20,
    })

    const hooks = (await Promise.all(rows.map(async (row) => {
      const transcript = await fetchTranscriptForVideo(row.videoUrl)
      const hook = extractOpeningHook(transcript)
      if (!hook) return null
      return {
        sourceId: row.id,
        platform: row.platform,
        creatorUsername: row.creatorUsername,
        postUrl: row.postUrl,
        hook,
        hookSource: "video_transcript",
        trendingScore: row.trendingScore,
      }
    }))).filter(Boolean)

    return NextResponse.json({
      ok: true,
      count: hooks.length,
      hooks,
      ranAt: new Date().toISOString(),
      note: "This cron generates transcript-based daily top hooks. Captions are intentionally not used as hooks.",
      transcriptProviderConfigured: Boolean(process.env.SOCIAL_TRANSCRIBE_API_URL),
    })
  } catch (error) {
    console.error("Social hook cron failed:", error)
    return NextResponse.json({ error: "Failed to refresh social hooks" }, { status: 500 })
  }
}

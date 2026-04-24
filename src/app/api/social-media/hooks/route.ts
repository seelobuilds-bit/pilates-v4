import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getFallbackHooks } from "@/lib/social/inspiration-fallback"
import { getSocialMediaMode } from "@/lib/social-media-mode"
import { getSession } from "@/lib/session"

const hookAiCache = new Map<string, string>()

const COUNTRY_TOKEN_MAP: Record<string, string[]> = {
  "United Kingdom": ["uk", "unitedkingdom", "britain", "england", "london", "scotland", "wales"],
  Ireland: ["ireland", "irish", "dublin"],
  Australia: ["australia", "australian", "aus", "sydney", "melbourne", "brisbane", "perth"],
  "United States": ["usa", "us", "america", "newyork", "losangeles", "miami", "chicago", "california", "texas"],
  Canada: ["canada", "canadian", "toronto", "vancouver"],
  "New Zealand": ["newzealand", "nz", "auckland", "wellington"],
}

function normalizeToken(value: string) {
  return value.trim().toLowerCase().replace(/^#/, "").replace(/\s+/g, "")
}

function splitTokenInput(value: string | null) {
  if (!value) return []
  return value
    .split(",")
    .map((entry) => normalizeToken(entry))
    .filter(Boolean)
}

function mapCountryTokens(country: string | null) {
  if (!country) return []
  const normalized = normalizeToken(country)
  const matchingEntry = Object.entries(COUNTRY_TOKEN_MAP).find(([label]) => normalizeToken(label) === normalized)
  if (matchingEntry) return matchingEntry[1]
  return [normalized]
}

function resolveTimeframeStart(timeframe: string | null) {
  if (!timeframe || timeframe === "all") return null

  const now = Date.now()
  switch (timeframe) {
    case "24h":
    case "daily":
      return new Date(now - 24 * 60 * 60 * 1000)
    case "7d":
    case "weekly":
      return new Date(now - 7 * 24 * 60 * 60 * 1000)
    case "30d":
    case "monthly":
      return new Date(now - 30 * 24 * 60 * 60 * 1000)
    case "90d":
      return new Date(now - 90 * 24 * 60 * 60 * 1000)
    default:
      return null
  }
}

function buildTokenFilter(tokens: string[]) {
  if (tokens.length === 0) return null

  return {
    OR: tokens.flatMap((token) => [
      { hashtags: { has: token } },
      { caption: { contains: token, mode: "insensitive" as const } },
      { creatorUsername: { contains: token, mode: "insensitive" as const } },
      { creatorDisplayName: { contains: token, mode: "insensitive" as const } },
      { category: { contains: token, mode: "insensitive" as const } },
      { contentStyle: { contains: token, mode: "insensitive" as const } },
    ]),
  }
}

function cleanupCaption(caption: string) {
  return caption
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/#[\p{L}\p{N}_]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function extractHook(caption: string | null) {
  if (!caption) return null
  const cleaned = cleanupCaption(caption)
  if (!cleaned) return null

  const sentence = cleaned.split(/[.!?]\s+/).find((segment) => segment.trim().length >= 8) || cleaned
  const trimmed = sentence.trim()
  if (!trimmed) return null
  if (trimmed.length <= 130) return trimmed
  return `${trimmed.slice(0, 127).trimEnd()}...`
}

function extractOpeningHook(videoText: string | null) {
  if (!videoText) return null
  const cleaned = cleanupCaption(videoText)
  if (!cleaned) return null
  const words = cleaned.split(/\s+/).filter(Boolean).slice(0, 18)
  if (words.length < 4) return null
  return words.join(" ")
}

function buildFallbackHook(caption: string | null) {
  if (!caption) return "Pilates result transformation story"
  const cleaned = cleanupCaption(caption)
  const words = cleaned.split(" ").filter(Boolean).slice(0, 14)
  if (words.length === 0) return "Pilates result transformation story"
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

async function extractHookWithAi(input: string, cacheKey: string) {
  if (hookAiCache.has(cacheKey)) {
    return hookAiCache.get(cacheKey) || null
  }

  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey || process.env.SOCIAL_HOOK_AI_ENABLED !== "1") return null

  try {
    const model = process.env.SOCIAL_HOOK_AI_MODEL || "gpt-4o-mini"
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 50,
        messages: [
          {
            role: "system",
            content:
              "Extract the opening spoken or on-screen video hook from this Pilates video transcript. Return plain text only, max 18 words, no quotes. Do not summarize the caption.",
          },
          {
            role: "user",
            content: input,
          },
        ],
      }),
    })
    if (!response.ok) return null
    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const hook = payload.choices?.[0]?.message?.content?.trim() || null
    if (!hook) return null
    hookAiCache.set(cacheKey, hook)
    return hook
  } catch {
    return null
  }
}

export async function GET(request: NextRequest) {
  const session = await getSession()

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const socialMode = getSocialMediaMode()
    const searchParams = request.nextUrl.searchParams
    const timeframe = searchParams.get("timeframe") || "24h"
    const platform = searchParams.get("platform")
    const country = searchParams.get("country")
    const tags = splitTokenInput(searchParams.get("tags"))
    const aiMode = searchParams.get("ai") === "1" || process.env.SOCIAL_HOOK_AI_ENABLED === "1"
    const allowCaptionFallback = searchParams.get("captionFallback") === "1" || process.env.SOCIAL_HOOKS_ALLOW_CAPTION_FALLBACK === "1"
    const limit = Math.min(50, Math.max(1, Number.parseInt(searchParams.get("limit") || "20", 10)))

    const where: Record<string, unknown> = { isHidden: false }
    const andClauses: Record<string, unknown>[] = []

    if (platform) {
      where.platform = platform
    }

    const timeframeStart = resolveTimeframeStart(timeframe)
    if (timeframeStart) {
      where.postedAt = { gte: timeframeStart }
    }

    // Keep hook extraction constrained to Pilates-centric content.
    andClauses.push({
      OR: [
        { hashtags: { has: "pilates" } },
        { caption: { contains: "pilates", mode: "insensitive" as const } },
        { category: { contains: "pilates", mode: "insensitive" as const } },
      ],
    })

    const countryTokens = mapCountryTokens(country)
    if (countryTokens.length > 0) {
      const countryFilter = buildTokenFilter(countryTokens)
      if (countryFilter) andClauses.push(countryFilter)
    }

    if (tags.length > 0) {
      const tagFilter = buildTokenFilter(tags)
      if (tagFilter) andClauses.push(tagFilter)
    }

    if (andClauses.length > 0) {
      where.AND = andClauses
    }

    const sourceRows = await db.trendingContent.findMany({
      where,
      select: {
        id: true,
        platform: true,
        postUrl: true,
        creatorUsername: true,
        caption: true,
        videoUrl: true,
        hashtags: true,
        postedAt: true,
        trendingScore: true,
        viewCount: true,
        likeCount: true,
        commentCount: true,
        shareCount: true,
      },
      orderBy: [
        { viewCount: "desc" },
        { likeCount: "desc" },
        { commentCount: "desc" },
        { shareCount: "desc" },
        { trendingScore: "desc" },
      ],
      take: 250,
    })

    if (sourceRows.length === 0 && socialMode !== "LIVE") {
      return NextResponse.json({
        hooks: getFallbackHooks({
          platform,
          countryTokens,
          tags,
          limit,
        }),
        generatedAt: new Date().toISOString(),
        timeframe,
        source: "fallback-library",
        aiEnabled: false,
        filtersApplied: {
          platform: platform || null,
          country: country || null,
          tags,
        },
      })
    }

    const dedupe = new Set<string>()
    const hookRows = await Promise.all(
      sourceRows.map(async (row, index) => {
        const transcript = await fetchTranscriptForVideo(row.videoUrl)
        const transcriptHook = extractOpeningHook(transcript)
        const aiHook = transcript && aiMode ? await extractHookWithAi(transcript, `${row.id}:${transcript.slice(0, 200)}`) : null
        const captionHook = allowCaptionFallback ? extractHook(row.caption) || buildFallbackHook(row.caption) : null
        const hook = aiHook || transcriptHook || captionHook
        if (!hook) return null
        return {
          id: `${row.id}:${index}`,
          sourceId: row.id,
          hook,
          hookSource: aiHook || transcriptHook ? "video_transcript" : "caption_fallback",
          platform: row.platform,
          creatorUsername: row.creatorUsername,
          postUrl: row.postUrl,
          hashtags: row.hashtags,
          postedAt: row.postedAt.toISOString(),
          trendingScore: row.trendingScore,
          stats: {
            views: row.viewCount,
            likes: row.likeCount,
            comments: row.commentCount,
            shares: row.shareCount,
          },
        }
      })
    )

    const hooks = hookRows
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
      .filter((entry) => {
        const key = normalizeToken(entry.hook)
        if (!key || dedupe.has(key)) return false
        dedupe.add(key)
        return true
      })
      .slice(0, limit)

    return NextResponse.json({
      hooks,
      generatedAt: new Date().toISOString(),
      timeframe,
      source: "trending-content",
      aiEnabled: aiMode && Boolean(process.env.OPENAI_API_KEY),
      requiresVideoText: !allowCaptionFallback,
      transcriptProviderConfigured: Boolean(process.env.SOCIAL_TRANSCRIBE_API_URL),
      filtersApplied: {
        platform: platform || null,
        country: country || null,
        tags,
      },
    })
  } catch (error) {
    console.error("Failed to build daily hooks:", error)
    return NextResponse.json({ error: "Failed to build daily hooks" }, { status: 500 })
  }
}

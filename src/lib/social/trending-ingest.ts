import { SocialContentType, SocialPlatform } from "@prisma/client"
import { db } from "@/lib/db"

type RawSourceItem = Record<string, unknown>

type NormalizedTrendingItem = {
  platform: SocialPlatform
  platformPostId: string
  postUrl: string
  creatorUsername: string
  creatorDisplayName: string | null
  creatorProfilePic: string | null
  creatorFollowers: number
  isVerified: boolean
  contentType: SocialContentType
  thumbnailUrl: string | null
  videoUrl: string | null
  caption: string | null
  hashtags: string[]
  viewCount: number
  likeCount: number
  commentCount: number
  shareCount: number
  saveCount: number
  category: string | null
  contentStyle: string | null
  difficulty: string | null
  postedAt: Date
  isFeatured: boolean
}

type IngestSourceStats = {
  received: number
  normalized: number
  upserted: number
  withVideoUrl: number
  withoutVideoUrl: number
  error?: string
}

type IngestSourceResult = {
  key: "instagram" | "tiktok" | "legacy" | "custom"
  items: RawSourceItem[]
  error?: string
}

function normalizePlatform(value: unknown): SocialPlatform | null {
  const raw = String(value || "").trim().toUpperCase()
  if (raw === "INSTAGRAM" || raw === "IG") return SocialPlatform.INSTAGRAM
  if (raw === "TIKTOK" || raw === "TT") return SocialPlatform.TIKTOK
  return null
}

function splitListEnv(value: string | undefined) {
  return String(value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function readPositiveIntEnv(name: string, fallback: number) {
  const parsed = Number.parseInt(process.env[name] || "", 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function normalizeHashtagKeyword(value: string) {
  return value.trim().replace(/^#/, "").replace(/\s+/g, "").toLowerCase()
}

function normalizeSearchTerm(value: string) {
  return value.trim().replace(/\s+/g, " ")
}

function toRecord(value: unknown) {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null
}

function normalizeContentType(value: unknown): SocialContentType {
  const raw = String(value || "").trim().toUpperCase()
  if (raw === "IMAGE") return SocialContentType.IMAGE
  if (raw === "CAROUSEL") return SocialContentType.CAROUSEL
  if (raw === "REEL") return SocialContentType.REEL
  if (raw === "STORY") return SocialContentType.STORY
  if (raw === "PHOTO") return SocialContentType.IMAGE
  if (raw === "SIDECAR") return SocialContentType.CAROUSEL
  if (raw === "VIDEO") return SocialContentType.VIDEO
  if (raw === "POST") return SocialContentType.IMAGE
  if (raw === "CLIP" || raw === "CLIPS" || raw === "SHORT_VIDEO") return SocialContentType.REEL
  return SocialContentType.VIDEO
}

function toInt(value: unknown, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.round(value))
  if (typeof value === "string") {
    const cleaned = value.replace(/[^0-9.-]/g, "")
    const parsed = Number.parseFloat(cleaned)
    if (Number.isFinite(parsed)) return Math.max(0, Math.round(parsed))
  }
  return fallback
}

function toStringOrNull(value: unknown) {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function firstStringOrNull(...values: unknown[]): string | null {
  for (const value of values) {
    if (Array.isArray(value)) {
      const fromArray: string | null = firstStringOrNull(...value)
      if (fromArray) return fromArray
      continue
    }
    const normalized = toStringOrNull(value)
    if (normalized) return normalized
  }
  return null
}

function toPostedAt(value: unknown) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value)
    if (Number.isFinite(parsed.getTime())) return parsed
  }
  return new Date()
}

function normalizeHashtagValue(value: unknown): string | null {
  const record = toRecord(value)
  const raw = record
    ? firstStringOrNull(record.name, record.tag, record.hashtag, record.title, record.value, record.text)
    : toStringOrNull(value)
  if (!raw) return null

  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/^#/, "")
    .replace(/[^\p{L}\p{N}_-]+/gu, "")

  if (!normalized || normalized === "objectobject" || normalized === "[objectobject]") return null
  return normalized
}

function normalizeHashtags(...values: unknown[]) {
  const tags = values.flatMap((value) => {
    if (Array.isArray(value)) return value.map(normalizeHashtagValue)
    if (typeof value === "string") return value.split(/[,\s]+/).map(normalizeHashtagValue)
    return [normalizeHashtagValue(value)]
  })

  return [...new Set(tags.filter((tag): tag is string => Boolean(tag)))]
}

function includesAny(text: string, tokens: string[]) {
  return tokens.some((token) => text.includes(token))
}

function inferContentTaxonomy(caption: string | null, hashtags: string[]) {
  const text = `${caption || ""} ${hashtags.join(" ")}`.toLowerCase()

  const categoryRules: Array<{ label: string; tokens: string[] }> = [
    { label: "Reformer", tokens: ["reformer", "reformerpilates", "megaformer"] },
    { label: "Mat Pilates", tokens: ["mat pilates", "matpilates", "matwork"] },
    { label: "Barre", tokens: ["barre"] },
    { label: "Studio Marketing", tokens: ["studio owner", "pilates studio", "booking", "lead", "marketing", "client acquisition"] },
    { label: "Teacher Education", tokens: ["teacher", "instructor", "cue", "cueing", "certification", "training"] },
    { label: "Mobility", tokens: ["mobility", "stretch", "flexibility", "release"] },
    { label: "Strength", tokens: ["strength", "core", "abs", "glutes", "burn"] },
    { label: "Pilates", tokens: ["pilates"] },
  ]

  const styleRules: Array<{ label: string; tokens: string[] }> = [
    { label: "Tutorial", tokens: ["how to", "tutorial", "learn", "try this", "step by step", "cue"] },
    { label: "Tips", tokens: ["tip", "tips", "mistake", "avoid", "instead", "hack"] },
    { label: "Routine", tokens: ["routine", "flow", "workout", "sequence", "class"] },
    { label: "Transformation", tokens: ["before", "after", "transformation", "result", "progress"] },
    { label: "Trend", tokens: ["trend", "viral", "pov", "challenge"] },
    { label: "Behind the Scenes", tokens: ["behind the scenes", "bts", "day in the life", "studio tour"] },
    { label: "Inspiration", tokens: ["inspo", "inspiration", "motivation"] },
  ]

  const category = categoryRules.find((rule) => includesAny(text, rule.tokens))?.label || "Pilates"
  const contentStyle = styleRules.find((rule) => includesAny(text, rule.tokens))?.label || "Inspiration"

  return { category, contentStyle }
}

function calculateTrendingScore(item: {
  postedAt: Date
  viewCount: number
  likeCount: number
  commentCount: number
  shareCount: number
}) {
  const totalEngagement = item.likeCount + item.commentCount + item.shareCount
  const engagementRate = item.viewCount > 0 ? (totalEngagement / item.viewCount) * 100 : 0
  const hoursOld = Math.max(1, (Date.now() - item.postedAt.getTime()) / (1000 * 60 * 60))
  const recencyBoost = Math.max(0, 100 - hoursOld)
  const engagementBoost = Math.log10(Math.max(1, item.viewCount)) * 10
  return {
    engagementRate,
    trendingScore: engagementRate * 10 + recencyBoost + engagementBoost,
  }
}

function normalizeSourceItem(item: RawSourceItem): NormalizedTrendingItem | null {
  const authorMeta = toRecord(item.authorMeta)
  const videoMeta = toRecord(item.videoMeta)

  const platform = normalizePlatform(
    item.platform ||
    item.source ||
    item.network ||
    (item.webVideoUrl || item.playCount || item.diggCount ? "TIKTOK" : null) ||
    (item.shortCode || item.shortcode || item.ownerUsername || item.ownerFullName ? "INSTAGRAM" : null)
  )
  const platformPostId = toStringOrNull(
    item.platformPostId ||
    item.postId ||
    item.id ||
    item.video_id ||
    item.media_id ||
    item.shortCode ||
    item.shortcode ||
    item["id"] ||
    item["inputUrl"]
  )
  const postUrl = toStringOrNull(
    item.postUrl ||
    item.url ||
    item.permalink ||
    item.link ||
    item.webVideoUrl ||
    item["webVideoUrl"]
  )
  const creatorUsername = toStringOrNull(
    item.creatorUsername ||
    item.username ||
    item.author ||
    item.authorUsername ||
    item.ownerUsername ||
    item["authorMeta.name"] ||
    authorMeta?.name ||
    authorMeta?.nickName
  )
  if (!platform || !platformPostId || !postUrl || !creatorUsername) return null

  const caption = toStringOrNull(
    item.caption ||
    item.description ||
    item.text ||
    item["text"]
  )
  const displayName = toStringOrNull(
    item.creatorDisplayName ||
    item.displayName ||
    item.authorName ||
    item.ownerFullName ||
    item["authorMeta.nickName"] ||
    authorMeta?.nickName
  )
  const profilePic = toStringOrNull(
    item.creatorProfilePic ||
    item.avatar ||
    item.profilePicture ||
    item.profilePicUrl ||
    item.displayUrl ||
    item["authorMeta.avatar"] ||
    authorMeta?.avatar
  )
  const thumbnailUrl = toStringOrNull(
    item.thumbnailUrl ||
    item.thumbnail ||
    item.cover ||
    item.covers ||
    item.imageUrl ||
    item.displayUrl ||
    item["videoMeta.coverUrl"] ||
    videoMeta?.coverUrl
  )
  const videoUrl = toStringOrNull(
    item.videoUrl ||
    item.video ||
    item.video_play_url ||
    item.videoUrlNoWatermark ||
    item.videoUrlNoWaterMark ||
    item.downloadedVideoUrl ||
    item.videoFileUrl ||
    item.playAddr ||
    item.playUrl ||
    item.downloadUrl ||
    item.mediaUrl ||
    item["videoMeta.playAddr"] ||
    item["videoMeta.downloadAddr"] ||
    item["videoMeta.videoUrl"] ||
    item["videoMeta.url"] ||
    item.downloadAddr ||
    videoMeta?.downloadAddr ||
    videoMeta?.playAddr ||
    videoMeta?.videoUrl ||
    videoMeta?.url ||
    firstStringOrNull(item.mediaUrls, item.videoUrls, videoMeta?.mediaUrls, videoMeta?.videoUrls)
  )
  const postedAt = toPostedAt(
    item.postedAt ||
    item.createdAt ||
    item.publishedAt ||
    item.create_time ||
    item.createTimeISO ||
    item.timestamp ||
    item.takenAtTimestamp
  )
  const hashtags = normalizeHashtags(item.hashtags, item.tags, item.hashtag, item.tag)
  const inferredTaxonomy = inferContentTaxonomy(caption, hashtags)

  return {
    platform,
    platformPostId,
    postUrl,
    creatorUsername,
    creatorDisplayName: displayName,
    creatorProfilePic: profilePic,
    creatorFollowers: toInt(
      item.creatorFollowers ||
      item.followers ||
      item.follower_count ||
      item["authorMeta.fans"] ||
      authorMeta?.fans
    ),
    isVerified: Boolean(item.isVerified ?? item.verified ?? item["authorMeta.verified"] ?? authorMeta?.verified),
    contentType: normalizeContentType(item.contentType || item.type || item.productType || item.product_type),
    thumbnailUrl,
    videoUrl,
    caption,
    hashtags,
    viewCount: toInt(item.viewCount || item.views || item.play_count || item.playCount || item.videoPlayCount || item.videoViewCount),
    likeCount: toInt(item.likeCount || item.likes || item.like_count || item.likesCount || item.diggCount),
    commentCount: toInt(item.commentCount || item.comments || item.comment_count || item.commentsCount),
    shareCount: toInt(item.shareCount || item.shares || item.share_count),
    saveCount: toInt(item.saveCount || item.saves || item.bookmark_count),
    category: toStringOrNull(item.category) || inferredTaxonomy.category,
    contentStyle: toStringOrNull(item.contentStyle || item.style) || inferredTaxonomy.contentStyle,
    difficulty: toStringOrNull(item.difficulty),
    postedAt,
    isFeatured: Boolean(item.isFeatured || item.featured),
  }
}

async function fetchFromCustomSource(limit: number) {
  const sourceUrl = process.env.SOCIAL_TRENDING_SOURCE_URL
  if (!sourceUrl) return []

  const headers: Record<string, string> = { Accept: "application/json" }
  if (process.env.SOCIAL_TRENDING_SOURCE_TOKEN) {
    headers.Authorization = `Bearer ${process.env.SOCIAL_TRENDING_SOURCE_TOKEN}`
  }

  const url = new URL(sourceUrl)
  if (!url.searchParams.has("limit")) {
    url.searchParams.set("limit", String(limit))
  }

  const response = await fetch(url.toString(), { headers })
  if (!response.ok) {
    throw new Error(`Custom trending source failed (${response.status})`)
  }
  const payload = (await response.json()) as unknown
  if (Array.isArray(payload)) return payload as RawSourceItem[]
  if (payload && typeof payload === "object" && Array.isArray((payload as { items?: unknown[] }).items)) {
    return ((payload as { items: unknown[] }).items || []) as RawSourceItem[]
  }
  return []
}

async function runApifyActor(actorId: string, token: string, input: Record<string, unknown>) {
  const apiActorId = actorId.trim().replace("/", "~")
  const runUrl = new URL(`https://api.apify.com/v2/acts/${apiActorId}/run-sync-get-dataset-items`)
  runUrl.searchParams.set("token", token)
  runUrl.searchParams.set("format", "json")
  runUrl.searchParams.set("clean", "true")

  const response = await fetch(runUrl.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(input),
  })

  if (!response.ok) {
    const errorText = await response.text().catch(() => "")
    const detail = errorText ? `: ${errorText.slice(0, 500)}` : ""
    throw new Error(`Apify actor ${actorId} failed (${response.status})${detail}`)
  }

  const payload = (await response.json()) as unknown
  return Array.isArray(payload) ? (payload as RawSourceItem[]) : []
}

function getInstagramHashtagSeeds() {
  const configured = splitListEnv(process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_HASHTAGS)
  const defaults = [
    "pilates",
    "reformerpilates",
    "matpilates",
    "wallpilates",
    "hotpilates",
    "pilatesstudio",
    "pilatesworkout",
    "pilatesinstructor",
    "pilatestutorial",
    "pilatesroutine",
    "pilatesabs",
    "pilatescore",
    "pilatesbody",
    "lagree",
    "barrepilates",
  ]
  return [...new Set([...defaults, ...configured].map(normalizeHashtagKeyword).filter(Boolean))]
}

function getInstagramSearchSeeds() {
  const configured = splitListEnv(process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_SEARCH_TERMS)
  const defaults = [
    "pilates",
    "reformer pilates",
    "mat pilates",
    "wall pilates",
    "hot pilates",
    "pilates workout",
    "pilates routine",
    "pilates for beginners",
    "pilates instructor",
    "pilates studio",
    "lagree pilates",
    "barre pilates",
  ]
  return [...new Set([...defaults, ...configured].map(normalizeSearchTerm).filter(Boolean))]
}

function getTikTokHashtagSeeds() {
  const configured = splitListEnv(process.env.SOCIAL_TRENDING_APIFY_TIKTOK_HASHTAGS)
  const defaults = [
    "pilates",
    "reformerpilates",
    "matpilates",
    "wallpilates",
    "hotpilates",
    "pilatesstudio",
    "pilatesworkout",
    "pilatesinstructor",
    "pilatestutorial",
    "pilatesroutine",
    "pilatesabs",
    "pilatescore",
    "pilatesbody",
    "lagree",
    "barrepilates",
  ]
  return [...new Set([...defaults, ...configured].map(normalizeHashtagKeyword).filter(Boolean))]
}

function getTikTokSearchSeeds() {
  const configured = splitListEnv(process.env.SOCIAL_TRENDING_APIFY_TIKTOK_SEARCH_TERMS)
  const defaults = [
    "pilates",
    "reformer pilates",
    "mat pilates",
    "wall pilates",
    "hot pilates",
    "pilates workout",
    "pilates routine",
    "pilates for beginners",
    "pilates instructor",
    "pilates studio",
    "lagree pilates",
    "barre pilates",
  ]
  return [...new Set([...defaults, ...configured].map(normalizeSearchTerm).filter(Boolean))]
}

async function fetchFromApifyInstagram(limit: number) {
  const token = process.env.SOCIAL_TRENDING_APIFY_TOKEN
  const hashtagActorId = process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_ACTOR_ID
  const searchActorId = process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_SEARCH_ACTOR_ID
  const keywordActorId = hashtagActorId || searchActorId
  if (!token || (!hashtagActorId && !keywordActorId)) return []

  const hashtags = getInstagramHashtagSeeds()
  const searchTerms = getInstagramSearchSeeds()

  const requests: Array<Promise<RawSourceItem[]>> = []

  if (hashtagActorId && hashtags.length > 0) {
    const resultsLimit = readPositiveIntEnv("SOCIAL_TRENDING_APIFY_INSTAGRAM_RESULTS_PER_SEED", Math.max(10, Math.ceil(limit / Math.max(1, hashtags.length))))
    requests.push(
      runApifyActor(hashtagActorId, token, {
        hashtags,
        resultsType: "reels",
        resultsLimit,
      })
    )
  }

  if (keywordActorId && searchTerms.length > 0) {
    const resultsLimit = readPositiveIntEnv("SOCIAL_TRENDING_APIFY_INSTAGRAM_SEARCH_RESULTS_PER_SEED", Math.max(10, Math.ceil(limit / Math.max(1, searchTerms.length))))
    requests.push(
      runApifyActor(keywordActorId, token, {
        hashtags: searchTerms,
        keywordSearch: true,
        resultsType: "reels",
        resultsLimit,
      })
    )
  }

  if (requests.length === 0) return []

  const settled = await Promise.allSettled(requests)
  const payload = settled.flatMap((result) => result.status === "fulfilled" ? result.value : [])

  if (payload.length === 0) {
    const firstError = settled.find((result) => result.status === "rejected")
    if (firstError?.status === "rejected") {
      throw firstError.reason
    }
  }

  return payload.slice(0, limit).map((item) => ({ ...item, platform: "INSTAGRAM" }))
}

async function fetchFromApifyTikTok(limit: number) {
  const token = process.env.SOCIAL_TRENDING_APIFY_TOKEN
  const actorId = process.env.SOCIAL_TRENDING_APIFY_TIKTOK_ACTOR_ID
  if (!token || !actorId) return []

  const hashtags = getTikTokHashtagSeeds()
  const search = getTikTokSearchSeeds()

  if (hashtags.length === 0 && search.length === 0) return []

  const seedCount = Math.max(1, hashtags.length + search.length)
  const resultsPerPage = readPositiveIntEnv("SOCIAL_TRENDING_APIFY_TIKTOK_RESULTS_PER_SEED", Math.max(10, Math.ceil(limit / seedCount)))
  const payload = await runApifyActor(actorId, token, {
    hashtags,
    searchQueries: search,
    resultsPerPage,
    shouldDownloadCovers: false,
    shouldDownloadSubtitles: false,
    shouldDownloadVideos: true,
    shouldDownloadSlideshowImages: false,
  })

  return payload.slice(0, limit).map((item) => ({ ...item, platform: "TIKTOK" }))
}

async function fetchFromLegacyApify(limit: number) {
  const token = process.env.SOCIAL_TRENDING_APIFY_TOKEN
  const actorId = process.env.SOCIAL_TRENDING_APIFY_ACTOR_ID
  if (!token || !actorId) return []

  return runApifyActor(actorId, token, {
    searchTerms: ["pilates", "reformer pilates", "pilates studio", "pilates workout"],
    maxItems: limit,
  })
}

async function fetchFromApify(limit: number): Promise<IngestSourceResult[]> {
  const instagramActorId = process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_ACTOR_ID
  const instagramSearchActorId = process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_SEARCH_ACTOR_ID
  const tiktokActorId = process.env.SOCIAL_TRENDING_APIFY_TIKTOK_ACTOR_ID

  if (!instagramActorId && !instagramSearchActorId && !tiktokActorId) {
    try {
      const items = await fetchFromLegacyApify(limit)
      return [{ key: "legacy", items }]
    } catch (error) {
      return [{ key: "legacy", items: [], error: error instanceof Error ? error.message : "Legacy Apify ingest failed" }]
    }
  }

  const [instagramResult, tiktokResult] = await Promise.all([
    fetchFromApifyInstagram(limit)
      .then((items) => ({ key: "instagram" as const, items }))
      .catch((error) => ({ key: "instagram" as const, items: [], error: error instanceof Error ? error.message : "Instagram Apify ingest failed" })),
    fetchFromApifyTikTok(limit)
      .then((items) => ({ key: "tiktok" as const, items }))
      .catch((error) => ({ key: "tiktok" as const, items: [], error: error instanceof Error ? error.message : "TikTok Apify ingest failed" })),
  ])

  return [instagramResult, tiktokResult]
}

export async function ingestTrendingContent(options?: { limit?: number }) {
  const provider = (process.env.SOCIAL_TRENDING_PROVIDER || "NONE").trim().toUpperCase()
  const configuredLimit = readPositiveIntEnv("SOCIAL_TRENDING_APIFY_LIMIT", 1500)
  const limit = Math.min(5000, Math.max(20, options?.limit ?? configuredLimit))
  const instagramHashtags = getInstagramHashtagSeeds()
  const instagramSearchTerms = getInstagramSearchSeeds()
  const tiktokHashtags = getTikTokHashtagSeeds()
  const tiktokSearchTerms = getTikTokSearchSeeds()

  const sourceResults: IngestSourceResult[] = provider === "APIFY"
    ? await fetchFromApify(limit)
    : [
        await fetchFromCustomSource(limit)
          .then((items) => ({ key: "custom" as const, items }))
          .catch((error) => ({ key: "custom" as const, items: [], error: error instanceof Error ? error.message : "Custom source ingest failed" })),
      ]

  const sourceStats = {} as Record<string, IngestSourceStats>
  let totalReceived = 0
  let totalNormalized = 0
  let totalUpserted = 0

  for (const sourceResult of sourceResults) {
    totalReceived += sourceResult.items.length

    const normalized = sourceResult.items
      .map(normalizeSourceItem)
      .filter((item): item is NormalizedTrendingItem => Boolean(item))
      .slice(0, limit)
    const normalizedWithVideoUrl = normalized.filter((item) => Boolean(item.videoUrl)).length

    let sourceUpserted = 0
    for (const item of normalized) {
      const metrics = calculateTrendingScore(item)
      await db.trendingContent.upsert({
        where: { platformPostId: item.platformPostId },
        update: {
          postUrl: item.postUrl,
          creatorUsername: item.creatorUsername,
          creatorDisplayName: item.creatorDisplayName,
          creatorProfilePic: item.creatorProfilePic,
          creatorFollowers: item.creatorFollowers,
          isVerified: item.isVerified,
          contentType: item.contentType,
          thumbnailUrl: item.thumbnailUrl,
          videoUrl: item.videoUrl,
          caption: item.caption,
          hashtags: item.hashtags,
          viewCount: item.viewCount,
          likeCount: item.likeCount,
          commentCount: item.commentCount,
          shareCount: item.shareCount,
          saveCount: item.saveCount,
          engagementRate: metrics.engagementRate,
          category: item.category,
          contentStyle: item.contentStyle,
          difficulty: item.difficulty,
          postedAt: item.postedAt,
          trendingScore: metrics.trendingScore,
          isFeatured: item.isFeatured,
          isHidden: false,
          lastUpdatedAt: new Date(),
        },
        create: {
          platform: item.platform,
          platformPostId: item.platformPostId,
          postUrl: item.postUrl,
          creatorUsername: item.creatorUsername,
          creatorDisplayName: item.creatorDisplayName,
          creatorProfilePic: item.creatorProfilePic,
          creatorFollowers: item.creatorFollowers,
          isVerified: item.isVerified,
          contentType: item.contentType,
          thumbnailUrl: item.thumbnailUrl,
          videoUrl: item.videoUrl,
          caption: item.caption,
          hashtags: item.hashtags,
          viewCount: item.viewCount,
          likeCount: item.likeCount,
          commentCount: item.commentCount,
          shareCount: item.shareCount,
          saveCount: item.saveCount,
          engagementRate: metrics.engagementRate,
          category: item.category,
          contentStyle: item.contentStyle,
          difficulty: item.difficulty,
          postedAt: item.postedAt,
          trendingScore: metrics.trendingScore,
          isFeatured: item.isFeatured,
        },
      })
      sourceUpserted += 1
    }

    sourceStats[sourceResult.key] = {
      received: sourceResult.items.length,
      normalized: normalized.length,
      upserted: sourceUpserted,
      withVideoUrl: normalizedWithVideoUrl,
      withoutVideoUrl: normalized.length - normalizedWithVideoUrl,
      ...(sourceResult.error ? { error: sourceResult.error } : {}),
    }

    totalNormalized += normalized.length
    totalUpserted += sourceUpserted
  }

  return {
    provider,
    received: totalReceived,
    normalized: totalNormalized,
    upserted: totalUpserted,
    requestedLimit: limit,
    ingestConfig: {
      instagramHashtagSeeds: instagramHashtags.length,
      instagramSearchSeeds: instagramSearchTerms.length,
      tiktokHashtagSeeds: tiktokHashtags.length,
      tiktokSearchSeeds: tiktokSearchTerms.length,
      instagramResultsPerSeed: readPositiveIntEnv(
        "SOCIAL_TRENDING_APIFY_INSTAGRAM_RESULTS_PER_SEED",
        Math.max(10, Math.ceil(limit / Math.max(1, instagramHashtags.length)))
      ),
      instagramSearchResultsPerSeed: readPositiveIntEnv(
        "SOCIAL_TRENDING_APIFY_INSTAGRAM_SEARCH_RESULTS_PER_SEED",
        Math.max(10, Math.ceil(limit / Math.max(1, instagramSearchTerms.length)))
      ),
      tiktokResultsPerSeed: readPositiveIntEnv(
        "SOCIAL_TRENDING_APIFY_TIKTOK_RESULTS_PER_SEED",
        Math.max(10, Math.ceil(limit / Math.max(1, tiktokHashtags.length + tiktokSearchTerms.length)))
      ),
    },
    sources: sourceStats,
  }
}

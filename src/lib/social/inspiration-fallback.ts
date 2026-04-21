import { SocialPlatform } from "@prisma/client"

type FallbackTrendingItem = {
  id: string
  platform: SocialPlatform
  postUrl: string
  creatorUsername: string
  creatorDisplayName: string | null
  creatorProfilePic: string | null
  creatorFollowers: number
  isVerified: boolean
  contentType: string
  thumbnailUrl: string | null
  caption: string | null
  hashtags: string[]
  viewCount: number
  likeCount: number
  commentCount: number
  shareCount: number
  saveCount: number
  engagementRate: number
  category: string | null
  contentStyle: string | null
  difficulty: string | null
  postedAt: string
  trendingScore: number
  isFeatured: boolean
}

export const FALLBACK_TRENDING_CONTENT: FallbackTrendingItem[] = [
  {
    id: "fallback-ig-1",
    platform: SocialPlatform.INSTAGRAM,
    postUrl: "https://www.instagram.com/reel/C8pilateshook1/",
    creatorUsername: "formfirstpilates",
    creatorDisplayName: "Form First Pilates",
    creatorProfilePic: null,
    creatorFollowers: 84200,
    isVerified: false,
    contentType: "REEL",
    thumbnailUrl: null,
    caption: "If your lower back always takes over in teasers, try this setup instead. #pilates #reformerpilates #pilatesinstructor",
    hashtags: ["pilates", "reformerpilates", "pilatesinstructor"],
    viewCount: 482000,
    likeCount: 23400,
    commentCount: 620,
    shareCount: 1800,
    saveCount: 4900,
    engagementRate: 6.35,
    category: "Reformer",
    contentStyle: "Tutorial",
    difficulty: "Intermediate",
    postedAt: "2026-04-18T10:00:00.000Z",
    trendingScore: 182,
    isFeatured: true,
  },
  {
    id: "fallback-tt-1",
    platform: SocialPlatform.TIKTOK,
    postUrl: "https://www.tiktok.com/@movewellpilates/video/745000000000000001",
    creatorUsername: "movewellpilates",
    creatorDisplayName: "Move Well Pilates",
    creatorProfilePic: null,
    creatorFollowers: 156000,
    isVerified: false,
    contentType: "VIDEO",
    thumbnailUrl: null,
    caption: "Three reformer cues that instantly make your classes feel more premium. #pilates #pilatesbusiness #reformer",
    hashtags: ["pilates", "pilatesbusiness", "reformer"],
    viewCount: 731000,
    likeCount: 54200,
    commentCount: 840,
    shareCount: 2600,
    saveCount: 0,
    engagementRate: 7.88,
    category: "Teaching",
    contentStyle: "Tips",
    difficulty: "All levels",
    postedAt: "2026-04-16T09:30:00.000Z",
    trendingScore: 191,
    isFeatured: true,
  },
  {
    id: "fallback-ig-2",
    platform: SocialPlatform.INSTAGRAM,
    postUrl: "https://www.instagram.com/reel/C8pilateshook2/",
    creatorUsername: "coastalcoreclub",
    creatorDisplayName: "Coastal Core Club",
    creatorProfilePic: null,
    creatorFollowers: 23100,
    isVerified: false,
    contentType: "REEL",
    thumbnailUrl: null,
    caption: "The cue that got our clients to finally stop gripping in footwork. #pilatesstudio #pilatescoach #reformer",
    hashtags: ["pilatesstudio", "pilatescoach", "reformer"],
    viewCount: 189000,
    likeCount: 10900,
    commentCount: 210,
    shareCount: 640,
    saveCount: 1600,
    engagementRate: 6.22,
    category: "Reformer",
    contentStyle: "Tips",
    difficulty: "Beginner",
    postedAt: "2026-04-15T12:15:00.000Z",
    trendingScore: 154,
    isFeatured: false,
  },
  {
    id: "fallback-tt-2",
    platform: SocialPlatform.TIKTOK,
    postUrl: "https://www.tiktok.com/@pilatesgrowthlab/video/745000000000000002",
    creatorUsername: "pilatesgrowthlab",
    creatorDisplayName: "Pilates Growth Lab",
    creatorProfilePic: null,
    creatorFollowers: 98300,
    isVerified: false,
    contentType: "VIDEO",
    thumbnailUrl: null,
    caption: "This one intro offer script outperformed every other launch post this month. #pilatesmarketing #pilates #studioowner",
    hashtags: ["pilatesmarketing", "pilates", "studioowner"],
    viewCount: 412000,
    likeCount: 30100,
    commentCount: 390,
    shareCount: 2100,
    saveCount: 0,
    engagementRate: 7.89,
    category: "Marketing",
    contentStyle: "Transformation",
    difficulty: "All levels",
    postedAt: "2026-04-14T16:20:00.000Z",
    trendingScore: 176,
    isFeatured: true,
  },
  {
    id: "fallback-ig-3",
    platform: SocialPlatform.INSTAGRAM,
    postUrl: "https://www.instagram.com/reel/C8pilateshook3/",
    creatorUsername: "teachereditstudio",
    creatorDisplayName: "Teacher Edit Studio",
    creatorProfilePic: null,
    creatorFollowers: 11800,
    isVerified: false,
    contentType: "REEL",
    thumbnailUrl: null,
    caption: "If your classes feel flat online, change this one camera angle first. #pilatescontent #pilatesteacher #contenttips",
    hashtags: ["pilatescontent", "pilatesteacher", "contenttips"],
    viewCount: 126000,
    likeCount: 8400,
    commentCount: 120,
    shareCount: 430,
    saveCount: 1100,
    engagementRate: 7.16,
    category: "Content Creation",
    contentStyle: "Tutorial",
    difficulty: "All levels",
    postedAt: "2026-04-13T08:45:00.000Z",
    trendingScore: 141,
    isFeatured: false,
  },
  {
    id: "fallback-tt-3",
    platform: SocialPlatform.TIKTOK,
    postUrl: "https://www.tiktok.com/@reformerresults/video/745000000000000003",
    creatorUsername: "reformerresults",
    creatorDisplayName: "Reformer Results",
    creatorProfilePic: null,
    creatorFollowers: 205000,
    isVerified: false,
    contentType: "VIDEO",
    thumbnailUrl: null,
    caption: "Why your best-performing Pilates content usually starts with a client mistake. #pilates #hooks #socialmedia",
    hashtags: ["pilates", "hooks", "socialmedia"],
    viewCount: 911000,
    likeCount: 66300,
    commentCount: 930,
    shareCount: 3410,
    saveCount: 0,
    engagementRate: 7.77,
    category: "Hooks",
    contentStyle: "Tips",
    difficulty: "All levels",
    postedAt: "2026-04-12T18:05:00.000Z",
    trendingScore: 198,
    isFeatured: true,
  },
]

function normalizeToken(value: string) {
  return value.trim().toLowerCase().replace(/^#/, "").replace(/\s+/g, "")
}

function matchesToken(value: string | null | undefined, token: string) {
  return String(value || "").toLowerCase().includes(token)
}

export function getFallbackTrendingContent(params: {
  platform?: string | null
  category?: string | null
  contentStyle?: string | null
  countryTokens?: string[]
  tags?: string[]
  search?: string | null
  sortBy?: string | null
  sortOrder?: "asc" | "desc"
  limit?: number
  offset?: number
}) {
  const normalizedSearch = normalizeToken(params.search || "")
  const items = FALLBACK_TRENDING_CONTENT.filter((item) => {
    if (params.platform && item.platform !== params.platform) return false
    if (params.category && item.category !== params.category) return false
    if (params.contentStyle && item.contentStyle !== params.contentStyle) return false

    const haystack = [
      item.caption || "",
      item.creatorUsername,
      item.creatorDisplayName || "",
      item.category || "",
      item.contentStyle || "",
      ...item.hashtags,
    ]
      .join(" ")
      .toLowerCase()

    if (normalizedSearch && !haystack.includes(normalizedSearch)) return false
    if (params.tags?.length && !params.tags.some((token) => haystack.includes(token))) return false
    if (params.countryTokens?.length && !params.countryTokens.some((token) => haystack.includes(token))) return false
    return true
  })

  const sortBy = params.sortBy || "trendingScore"
  const direction = params.sortOrder === "asc" ? 1 : -1
  items.sort((a, b) => {
    if (sortBy === "postedAt") {
      return (new Date(a.postedAt).getTime() - new Date(b.postedAt).getTime()) * direction
    }
    const left = Number((a as Record<string, unknown>)[sortBy] || 0)
    const right = Number((b as Record<string, unknown>)[sortBy] || 0)
    return (left - right) * direction
  })

  const limit = params.limit ?? 50
  const offset = params.offset ?? 0
  const content = items.slice(offset, offset + limit)

  return {
    content,
    total: items.length,
    featured: items.filter((item) => item.isFeatured).slice(0, 5),
    filters: {
      categories: [...new Set(FALLBACK_TRENDING_CONTENT.map((item) => item.category).filter(Boolean))],
      contentStyles: [...new Set(FALLBACK_TRENDING_CONTENT.map((item) => item.contentStyle).filter(Boolean))],
      countries: ["United Kingdom", "Australia", "United States"],
      tags: [...new Set(FALLBACK_TRENDING_CONTENT.flatMap((item) => item.hashtags.map(normalizeToken)))].slice(0, 100),
    },
    pagination: {
      limit,
      offset,
      hasMore: offset + content.length < items.length,
    },
    source: "fallback-library",
  }
}

export function getFallbackHooks(params: {
  platform?: string | null
  tags?: string[]
  countryTokens?: string[]
  limit?: number
}) {
  const trending = getFallbackTrendingContent({
    platform: params.platform,
    tags: params.tags,
    countryTokens: params.countryTokens,
    sortBy: "trendingScore",
    sortOrder: "desc",
    limit: 50,
    offset: 0,
  }).content

  const hooks = trending.map((item, index) => {
    const sourceLine =
      item.caption?.split(/[.!?]/).map((segment) => segment.trim()).find((segment) => segment.length >= 12) ||
      `${item.creatorUsername} Pilates hook`

    return {
      id: `${item.id}:fallback-hook:${index}`,
      sourceId: item.id,
      hook: sourceLine.length > 130 ? `${sourceLine.slice(0, 127).trimEnd()}...` : sourceLine,
      platform: item.platform,
      creatorUsername: item.creatorUsername,
      postUrl: item.postUrl,
      hashtags: item.hashtags,
      postedAt: item.postedAt,
      trendingScore: item.trendingScore,
      stats: {
        views: item.viewCount,
        likes: item.likeCount,
        comments: item.commentCount,
      },
    }
  })

  return hooks.slice(0, params.limit ?? 20)
}

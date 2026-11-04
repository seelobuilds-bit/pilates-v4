import { NextRequest, NextResponse } from "next/server"
import { getInstagramFollowUpDispatchStatus } from "@/lib/social/follow-ups"
import { getSocialMediaMode } from "@/lib/social-media-mode"
import { getSession } from "@/lib/session"
import { missingProviderEnv } from "@/lib/social/oauth"
import { db } from "@/lib/db"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"
import { INSTAGRAM_CONNECT_PREVIEW_MESSAGE, isInstagramConnectSite } from "@/lib/social/instagram-connect"

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const disabledResponse = await requireSocialFeatureGate(session.user.studioId)
  if (disabledResponse) return disabledResponse

  const mode = getSocialMediaMode()
  const instagramMissing = missingProviderEnv("INSTAGRAM")
  const tiktokMissing = missingProviderEnv("TIKTOK")
  const followUpDispatch = getInstagramFollowUpDispatchStatus()
  const [
    trendingTotal,
    trendingByPlatform,
    trendingPlayableByPlatform,
    latestTrendingUpdate,
  ] = await Promise.all([
    db.trendingContent.count({ where: { isHidden: false } }),
    db.trendingContent.groupBy({
      by: ["platform"],
      where: { isHidden: false },
      _count: true,
    }),
    db.trendingContent.groupBy({
      by: ["platform"],
      where: { isHidden: false, videoUrl: { not: null } },
      _count: true,
    }),
    db.trendingContent.findFirst({
      where: { isHidden: false },
      orderBy: { lastUpdatedAt: "desc" },
      select: { lastUpdatedAt: true, postedAt: true },
    }),
  ])

  return NextResponse.json({
    mode,
    liveEnabled: mode === "LIVE",
    providers: {
      instagram: {
        ready: instagramMissing.length === 0,
        missingEnv: instagramMissing,
        // Previews can't connect Instagram (see /api/social-media/oauth/start).
        connectSite: isInstagramConnectSite(request.nextUrl.origin)
          ? { allowed: true, message: null }
          : { allowed: false, message: INSTAGRAM_CONNECT_PREVIEW_MESSAGE },
        webhook: {
          verifyTokenConfigured: Boolean(process.env.SOCIAL_INSTAGRAM_WEBHOOK_VERIFY_TOKEN),
        },
      },
      tiktok: {
        ready: tiktokMissing.length === 0,
        missingEnv: tiktokMissing,
      },
    },
    transcribe: {
      enabled: Boolean(process.env.SOCIAL_TRANSCRIBE_API_URL),
      providerUrlConfigured: Boolean(process.env.SOCIAL_TRANSCRIBE_API_URL),
    },
    hookAi: {
      enabled: process.env.SOCIAL_HOOK_AI_ENABLED === "1",
      openAiConfigured: Boolean(process.env.OPENAI_API_KEY),
      model: process.env.SOCIAL_HOOK_AI_MODEL || "gpt-4o-mini",
    },
    followUps: {
      scheduler: followUpDispatch.qstashConfigured ? "QSTASH" : "none",
      qstashConfigured: followUpDispatch.qstashConfigured,
      workerSecretConfigured: followUpDispatch.workerSecretConfigured,
      baseUrlConfigured: followUpDispatch.baseUrlConfigured,
    },
    trendingIngest: {
      provider: process.env.SOCIAL_TRENDING_PROVIDER || "none",
      customSourceConfigured: Boolean(process.env.SOCIAL_TRENDING_SOURCE_URL),
      apifyConfigured: Boolean(
        process.env.SOCIAL_TRENDING_APIFY_TOKEN &&
        (
          (
            (process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_ACTOR_ID || process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_SEARCH_ACTOR_ID) &&
            process.env.SOCIAL_TRENDING_APIFY_TIKTOK_ACTOR_ID
          ) ||
          process.env.SOCIAL_TRENDING_APIFY_ACTOR_ID
        )
      ),
      apify: {
        tokenConfigured: Boolean(process.env.SOCIAL_TRENDING_APIFY_TOKEN),
        instagramActorConfigured: Boolean(process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_ACTOR_ID),
        instagramSearchActorConfigured: Boolean(process.env.SOCIAL_TRENDING_APIFY_INSTAGRAM_SEARCH_ACTOR_ID),
        tiktokActorConfigured: Boolean(process.env.SOCIAL_TRENDING_APIFY_TIKTOK_ACTOR_ID),
        legacyActorConfigured: Boolean(process.env.SOCIAL_TRENDING_APIFY_ACTOR_ID),
      },
      library: {
        total: trendingTotal,
        byPlatform: Object.fromEntries(trendingByPlatform.map((row) => [row.platform, row._count])),
        playableByPlatform: Object.fromEntries(trendingPlayableByPlatform.map((row) => [row.platform, row._count])),
        latestUpdatedAt: latestTrendingUpdate?.lastUpdatedAt?.toISOString() || null,
        newestPostAt: latestTrendingUpdate?.postedAt?.toISOString() || null,
      },
    },
  })
}

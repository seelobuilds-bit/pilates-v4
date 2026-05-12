import { SocialPlatform } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSocialMediaMode } from "@/lib/social-media-mode"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"
import {
  exchangeInstagramCode,
  getSocialOauthDebugLines,
  getProviderConfig,
  exchangeTikTokCode,
  missingProviderEnv,
  parseSignedSocialOauthState,
  parseSocialPlatform,
  resolveCallbackUrl,
} from "@/lib/social/oauth"

function buildRedirectUrl(
  request: NextRequest,
  returnPath: string,
  status: string,
  message?: string,
  debug?: string
) {
  const target = new URL(returnPath, request.nextUrl.origin)
  target.searchParams.set("oauth", status)
  if (message) target.searchParams.set("oauthMessage", message)
  if (debug) target.searchParams.set("oauthDebug", debug)
  return NextResponse.redirect(target)
}

function formatOauthErrorMessage(error: unknown) {
  if (!(error instanceof Error)) return "OAuth callback failed"
  const message = error.message.replace(/\s+/g, " ").trim()
  if (!message) return "OAuth callback failed"
  return message.slice(0, 240)
}

function buildInstagramOauthDebugOutput(
  request: NextRequest,
  authorizeRedirectUri: string | null | undefined,
  error?: unknown
) {
  const tokenExchangeRedirectUri = resolveCallbackUrl(request, "INSTAGRAM")
  const tokenConfig = getProviderConfig("INSTAGRAM")
  const normalizedAuthorizeRedirectUri = authorizeRedirectUri || "(missing from OAuth state)"
  const extraLines = getSocialOauthDebugLines(error)

  return [
    `authorize redirectUri: ${normalizedAuthorizeRedirectUri}`,
    `tokenExchange redirectUri: ${tokenExchangeRedirectUri}`,
    `exact equality: ${String(normalizedAuthorizeRedirectUri === tokenExchangeRedirectUri)}`,
    `app/client ID: ${tokenConfig.clientId || "(missing)"}`,
    `token endpoint: ${tokenConfig.tokenUrl}`,
    `long-lived token endpoint: ${process.env.SOCIAL_INSTAGRAM_LONG_LIVED_TOKEN_URL || "https://graph.instagram.com/access_token"}`,
    ...(extraLines.length > 0 ? extraLines : []),
  ].join("\n")
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ platform: string }> }
) {
  const { platform: rawPlatform } = await params
  const platform = parseSocialPlatform(rawPlatform)
  if (!platform) {
    return NextResponse.json({ error: "Invalid platform callback" }, { status: 400 })
  }

  const statePayload = parseSignedSocialOauthState(request.nextUrl.searchParams.get("state"))
  const fallbackPath = platform === "TIKTOK" ? "/teacher/social" : "/studio/marketing/social"
  if (!statePayload) {
    return buildRedirectUrl(request, fallbackPath, "error", "Invalid or expired OAuth state")
  }
  if (statePayload.platform !== platform) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", "OAuth platform mismatch")
  }

  const session = await getSession()
  if (!session?.user?.id || session.user.id !== statePayload.userId) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", "Session expired, please try again")
  }
  const disabledResponse = await requireSocialFeatureGate(session.user.studioId)
  if (disabledResponse) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", "Social Media is not available")
  }

  if (getSocialMediaMode() !== "LIVE") {
    return buildRedirectUrl(request, statePayload.returnPath, "error", "LIVE social mode is not enabled")
  }

  const missingEnv = missingProviderEnv(platform)
  if (missingEnv.length > 0) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", `Missing config: ${missingEnv.join(", ")}`)
  }

  const providerError = request.nextUrl.searchParams.get("error_description") || request.nextUrl.searchParams.get("error")
  if (providerError) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", providerError)
  }

  const code = request.nextUrl.searchParams.get("code")
  if (!code) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", "Missing OAuth code")
  }

  try {
    const tokenData = platform === "INSTAGRAM"
      ? await exchangeInstagramCode(request, code)
      : await exchangeTikTokCode(request, code)

    await db.socialMediaAccount.upsert({
      where: {
        platform_platformUserId: {
          platform: platform as SocialPlatform,
          platformUserId: tokenData.platformUserId,
        },
      },
      update: {
        username: tokenData.username,
        displayName: tokenData.displayName,
        profilePicture: tokenData.profilePicture,
        accessToken: tokenData.accessToken,
        refreshToken: tokenData.refreshToken,
        tokenExpiresAt: tokenData.tokenExpiresAt,
        isActive: true,
        followerCount: tokenData.followerCount,
        followingCount: tokenData.followingCount,
        postsCount: tokenData.postsCount,
        lastSyncedAt: new Date(),
        studioId: statePayload.ownerType === "STUDIO" ? statePayload.studioId : null,
        teacherId: statePayload.ownerType === "TEACHER" ? statePayload.teacherId : null,
      },
      create: {
        platform: platform as SocialPlatform,
        platformUserId: tokenData.platformUserId,
        username: tokenData.username,
        displayName: tokenData.displayName,
        profilePicture: tokenData.profilePicture,
        accessToken: tokenData.accessToken,
        refreshToken: tokenData.refreshToken,
        tokenExpiresAt: tokenData.tokenExpiresAt,
        followerCount: tokenData.followerCount,
        followingCount: tokenData.followingCount,
        postsCount: tokenData.postsCount,
        isActive: true,
        lastSyncedAt: new Date(),
        studioId: statePayload.ownerType === "STUDIO" ? statePayload.studioId : null,
        teacherId: statePayload.ownerType === "TEACHER" ? statePayload.teacherId : null,
      },
      select: { id: true },
    })

    const successMessage =
      platform === "INSTAGRAM"
        ? "Connected Instagram professional account"
        : tokenData.platformUserId

    return buildRedirectUrl(request, statePayload.returnPath, "connected", successMessage)
  } catch (error) {
    console.error(`Failed to complete ${platform} OAuth callback:`, error)
    const debugOutput =
      platform === "INSTAGRAM"
        ? buildInstagramOauthDebugOutput(request, statePayload.authorizeRedirectUri, error)
        : undefined

    return buildRedirectUrl(
      request,
      statePayload.returnPath,
      "error",
      formatOauthErrorMessage(error),
      debugOutput
    )
  }
}

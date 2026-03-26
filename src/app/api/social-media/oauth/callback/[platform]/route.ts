import { SocialPlatform } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSocialMediaMode } from "@/lib/social-media-mode"
import { getSession } from "@/lib/session"
import {
  exchangeInstagramCode,
  exchangeTikTokCode,
  missingProviderEnv,
  parseSignedSocialOauthState,
  parseSocialPlatform,
} from "@/lib/social/oauth"

function buildRedirectUrl(request: NextRequest, returnPath: string, status: string, message?: string) {
  const target = new URL(returnPath, request.nextUrl.origin)
  target.searchParams.set("oauth", status)
  if (message) target.searchParams.set("oauthMessage", message)
  return NextResponse.redirect(target)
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

    const accounts = Array.isArray(tokenData) ? tokenData : [tokenData]
    const savedAccounts = await Promise.all(
      accounts.map((account) =>
        db.socialMediaAccount.upsert({
          where: {
            platform_platformUserId: {
              platform: platform as SocialPlatform,
              platformUserId: account.platformUserId,
            },
          },
          update: {
            username: account.username,
            displayName: account.displayName,
            profilePicture: account.profilePicture,
            accessToken: account.accessToken,
            refreshToken: account.refreshToken,
            tokenExpiresAt: account.tokenExpiresAt,
            isActive: true,
            followerCount: account.followerCount,
            followingCount: account.followingCount,
            postsCount: account.postsCount,
            lastSyncedAt: new Date(),
            studioId: statePayload.ownerType === "STUDIO" ? statePayload.studioId : null,
            teacherId: statePayload.ownerType === "TEACHER" ? statePayload.teacherId : null,
          },
          create: {
            platform: platform as SocialPlatform,
            platformUserId: account.platformUserId,
            username: account.username,
            displayName: account.displayName,
            profilePicture: account.profilePicture,
            accessToken: account.accessToken,
            refreshToken: account.refreshToken,
            tokenExpiresAt: account.tokenExpiresAt,
            followerCount: account.followerCount,
            followingCount: account.followingCount,
            postsCount: account.postsCount,
            isActive: true,
            lastSyncedAt: new Date(),
            studioId: statePayload.ownerType === "STUDIO" ? statePayload.studioId : null,
            teacherId: statePayload.ownerType === "TEACHER" ? statePayload.teacherId : null,
          },
          select: { id: true },
        })
      )
    )

    const successMessage =
      platform === "INSTAGRAM"
        ? savedAccounts.length > 1
          ? `Connected ${savedAccounts.length} Instagram professional accounts`
          : "Connected 1 Instagram professional account"
        : savedAccounts[0]?.id

    return buildRedirectUrl(request, statePayload.returnPath, "connected", successMessage)
  } catch (error) {
    console.error(`Failed to complete ${platform} OAuth callback:`, error)
    return buildRedirectUrl(request, statePayload.returnPath, "error", "OAuth callback failed")
  }
}

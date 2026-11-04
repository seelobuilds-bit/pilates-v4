import { SocialPlatform } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSocialMediaMode } from "@/lib/social-media-mode"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"
import {
  CALLBACK_ORIGIN_MESSAGES,
  INSTAGRAM_CONNECT_ERRORS,
  INSTAGRAM_CONNECT_PREVIEW_MESSAGE,
  checkCallbackOrigin,
  checkConnectSession,
  describeInstagramConnectError,
  isInstagramConnectSite,
} from "@/lib/social/instagram-connect"
import {
  instagramChangesAllowed,
  saveInstagramLoginIds,
  setStudioRepliesReady,
  subscribeInstagramReplies,
} from "@/lib/social/instagram-account-admin"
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

/** Instagram errors are shown in plain words; the raw text goes into the technical details. */
function errorRedirect(request: NextRequest, platform: string, returnPath: string, raw: string, debug?: string) {
  if (platform !== "INSTAGRAM") return buildRedirectUrl(request, returnPath, "error", raw, debug)
  const friendly = describeInstagramConnectError(raw)
  const details = [friendly.message === raw ? null : `Instagram said: ${raw}`, debug].filter(Boolean).join("\n")
  return buildRedirectUrl(request, returnPath, "error", friendly.message, details || undefined)
}

function buildInstagramOauthDebugOutput(
  request: NextRequest,
  authorizeRedirectUri: string | null | undefined,
  error?: unknown
) {
  const tokenExchangeRedirectUri = authorizeRedirectUri || resolveCallbackUrl(request, "INSTAGRAM")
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
    return errorRedirect(request, platform, fallbackPath, "Invalid or expired OAuth state")
  }
  if (statePayload.platform !== platform) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", "OAuth platform mismatch")
  }

  // The login must come back to the same copy of CURRENT it started on. Checked before anything
  // else touches the database, so a preview can never save a connection into live (or the reverse).
  if (platform === "INSTAGRAM" && !isInstagramConnectSite(request.nextUrl.origin)) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", INSTAGRAM_CONNECT_PREVIEW_MESSAGE)
  }
  const originCheck = checkCallbackOrigin({
    authorizeRedirectUri: statePayload.authorizeRedirectUri,
    callbackOrigin: request.nextUrl.origin,
  })
  if (!originCheck.ok) {
    return buildRedirectUrl(
      request,
      statePayload.returnPath,
      "error",
      CALLBACK_ORIGIN_MESSAGES[originCheck.reason],
      `started at: ${statePayload.authorizeRedirectUri || "(missing)"}\nreturned to: ${request.nextUrl.origin}`
    )
  }

  const session = await getSession()
  // The person, studio and role must still match the signed state from when Connect was pressed.
  if (!session?.user?.id || !checkConnectSession(session.user, statePayload)) {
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

  const providerError =
    request.nextUrl.searchParams.get("error_description") ||
    request.nextUrl.searchParams.get("error_reason") ||
    request.nextUrl.searchParams.get("error")
  if (providerError) {
    return errorRedirect(request, platform, statePayload.returnPath, providerError)
  }

  const code = request.nextUrl.searchParams.get("code")
  if (!code) {
    return buildRedirectUrl(request, statePayload.returnPath, "error", "Missing OAuth code")
  }

  const ownerStudioId = statePayload.ownerType === "STUDIO" ? statePayload.studioId : null
  const ownerTeacherId = statePayload.ownerType === "TEACHER" ? statePayload.teacherId : null

  try {
    const tokenData = platform === "INSTAGRAM"
      ? await exchangeInstagramCode(request, code, statePayload.authorizeRedirectUri)
      : await exchangeTikTokCode(request, code, statePayload.authorizeRedirectUri)

    if (platform === "INSTAGRAM") {
      // An Instagram account belongs to one CURRENT owner at a time: never take it from another
      // studio or teacher, even a disconnected one, because its flows and saved messages would move
      // with it. That owner disconnects it first (or CURRENT support does).
      const existing = await db.socialMediaAccount.findUnique({
        where: { platform_platformUserId: { platform: SocialPlatform.INSTAGRAM, platformUserId: tokenData.platformUserId } },
        select: { studioId: true, teacherId: true },
      })
      const ownedHere = existing && existing.studioId === ownerStudioId && existing.teacherId === ownerTeacherId
      if (existing && !ownedHere) {
        return buildRedirectUrl(request, statePayload.returnPath, "error", INSTAGRAM_CONNECT_ERRORS.already_connected_elsewhere)
      }
      // One studio Instagram account per studio (teachers' own accounts are separate).
      if (ownerStudioId) {
        const other = await db.socialMediaAccount.findFirst({
          where: {
            studioId: ownerStudioId,
            teacherId: null,
            platform: SocialPlatform.INSTAGRAM,
            isActive: true,
            NOT: { platformUserId: tokenData.platformUserId },
          },
          select: { username: true },
        })
        if (other) {
          return buildRedirectUrl(
            request,
            statePayload.returnPath,
            "error",
            INSTAGRAM_CONNECT_ERRORS.studio_has_account,
            `connected now: @${other.username}\ntried: @${tokenData.username}`
          )
        }
      }
    }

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
        studioId: ownerStudioId,
        teacherId: ownerTeacherId,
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
        studioId: ownerStudioId,
        teacherId: ownerTeacherId,
      },
      select: { id: true },
    })

    let successMessage = tokenData.platformUserId
    if (platform === "INSTAGRAM") {
      await saveInstagramLoginIds(tokenData.platformUserId, tokenData.loginUserIds)
      // Replies (story replies and DM flows) only reach CURRENT once the account is subscribed.
      const repliesOn = await subscribeInstagramReplies(tokenData.accessToken)
      if (ownerStudioId) await setStudioRepliesReady(ownerStudioId, repliesOn ? new Date() : null)
      // Test copies (staging, local) never change anything in Instagram, so they don't mention replies.
      successMessage = !instagramChangesAllowed()
        ? `Connected @${tokenData.username}.`
        : repliesOn
          ? `Connected @${tokenData.username}. Replies are switched on.`
          : `Connected @${tokenData.username}. Replies will switch on shortly.`
    }

    return buildRedirectUrl(request, statePayload.returnPath, "connected", successMessage)
  } catch (error) {
    console.error(`Failed to complete ${platform} OAuth callback:`, error)
    const debugOutput =
      platform === "INSTAGRAM"
        ? buildInstagramOauthDebugOutput(request, statePayload.authorizeRedirectUri, error)
        : undefined

    return errorRedirect(request, platform, statePayload.returnPath, formatOauthErrorMessage(error), debugOutput)
  }
}

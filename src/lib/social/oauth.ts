import { createHmac, timingSafeEqual } from "node:crypto"
import type { NextRequest } from "next/server"
import { resolveSocialCallbackUrl } from "./instagram-connect"

export type SocialPlatform = "INSTAGRAM" | "TIKTOK"
export type SocialOwnerType = "STUDIO" | "TEACHER"

export class SocialOauthError extends Error {
  debugLines: string[]

  constructor(message: string, debugLines: string[] = []) {
    super(message)
    this.name = "SocialOauthError"
    this.debugLines = debugLines
  }
}

type SocialOauthStatePayload = {
  userId: string
  studioId: string
  teacherId: string | null
  ownerType: SocialOwnerType
  platform: SocialPlatform
  returnPath: string
  authorizeRedirectUri?: string | null
  exp: number
}

function base64UrlEncode(value: string) {
  return Buffer.from(value, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "")
}

function base64UrlDecode(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/")
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4))
  return Buffer.from(normalized + padding, "base64").toString("utf8")
}

function signStatePayload(encodedPayload: string, secret: string) {
  return createHmac("sha256", secret).update(encodedPayload).digest("hex")
}

function getStateSecret() {
  return process.env.SOCIAL_OAUTH_STATE_SECRET || process.env.NEXTAUTH_SECRET || ""
}

export function createSignedSocialOauthState(payload: Omit<SocialOauthStatePayload, "exp">, ttlSeconds = 60 * 15) {
  const secret = getStateSecret()
  if (!secret) {
    throw new Error("Missing SOCIAL_OAUTH_STATE_SECRET (or NEXTAUTH_SECRET)")
  }

  const fullPayload: SocialOauthStatePayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  }
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload))
  const signature = signStatePayload(encodedPayload, secret)
  return `${encodedPayload}.${signature}`
}

export function parseSignedSocialOauthState(state: string | null): SocialOauthStatePayload | null {
  if (!state) return null
  const [encodedPayload, signature] = state.split(".")
  if (!encodedPayload || !signature) return null

  const secret = getStateSecret()
  if (!secret) return null
  const expectedSignature = signStatePayload(encodedPayload, secret)
  const signatureBuf = Buffer.from(signature, "utf8")
  const expectedBuf = Buffer.from(expectedSignature, "utf8")
  if (signatureBuf.length !== expectedBuf.length || !timingSafeEqual(signatureBuf, expectedBuf)) {
    return null
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encodedPayload)) as SocialOauthStatePayload
    if (!payload?.userId || !payload.studioId || !payload.ownerType || !payload.platform || !payload.exp) {
      return null
    }
    if (payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload
  } catch {
    return null
  }
}

export function parseSocialPlatform(value: string | null): SocialPlatform | null {
  const normalized = String(value || "").trim().toUpperCase()
  if (normalized === "INSTAGRAM" || normalized === "TIKTOK") {
    return normalized
  }
  return null
}

export function parseSocialOwnerType(value: string | null): SocialOwnerType | null {
  const normalized = String(value || "").trim().toUpperCase()
  if (normalized === "STUDIO" || normalized === "TEACHER") {
    return normalized
  }
  return null
}

export function getSocialOauthDebugLines(error: unknown) {
  return error instanceof SocialOauthError ? error.debugLines : []
}

function sanitizeReturnPath(path: string | null) {
  if (!path) return "/studio/marketing/social"
  if (!path.startsWith("/")) return "/studio/marketing/social"
  if (path.startsWith("//")) return "/studio/marketing/social"
  return path
}

type ProviderConfig = {
  clientId: string
  clientSecret: string
  authorizeUrl: string
  tokenUrl: string
  defaultScopes: string
  redirectUriOverride?: string
}

/**
 * What CURRENT asks Instagram for, and so what Meta's App Review must approve:
 * basic (profile), content_publish (auto stories) and manage_messages (replies and DM flows).
 * instagram_business_manage_comments was dropped on 4 Nov 2026: nothing ever subscribed accounts to
 * comment webhooks, so "Comment keyword" flows never received a comment, and asking for a
 * permission App Review has not approved would stop non-tester studios from logging in.
 */
export const INSTAGRAM_DEFAULT_SCOPES =
  "instagram_business_basic,instagram_business_manage_messages,instagram_business_content_publish"

export function getProviderConfig(platform: SocialPlatform): ProviderConfig {
  if (platform === "INSTAGRAM") {
    return {
      clientId: process.env.SOCIAL_INSTAGRAM_CLIENT_ID || process.env.SOCIAL_INSTAGRAM_APP_ID || "",
      clientSecret: process.env.SOCIAL_INSTAGRAM_CLIENT_SECRET || process.env.SOCIAL_INSTAGRAM_APP_SECRET || "",
      authorizeUrl: process.env.SOCIAL_INSTAGRAM_AUTHORIZE_URL || "https://www.instagram.com/oauth/authorize",
      tokenUrl: process.env.SOCIAL_INSTAGRAM_TOKEN_URL || "https://api.instagram.com/oauth/access_token",
      defaultScopes: process.env.SOCIAL_INSTAGRAM_SCOPES || INSTAGRAM_DEFAULT_SCOPES,
      redirectUriOverride: process.env.SOCIAL_INSTAGRAM_REDIRECT_URI,
    }
  }

  return {
    clientId: process.env.SOCIAL_TIKTOK_CLIENT_KEY || "",
    clientSecret: process.env.SOCIAL_TIKTOK_CLIENT_SECRET || "",
    authorizeUrl: process.env.SOCIAL_TIKTOK_AUTHORIZE_URL || "https://www.tiktok.com/v2/auth/authorize/",
    tokenUrl: process.env.SOCIAL_TIKTOK_TOKEN_URL || "https://open.tiktokapis.com/v2/oauth/token/",
    defaultScopes: process.env.SOCIAL_TIKTOK_SCOPES || "user.info.basic,video.list",
    redirectUriOverride: process.env.SOCIAL_TIKTOK_REDIRECT_URI,
  }
}

export function missingProviderEnv(platform: SocialPlatform) {
  const config = getProviderConfig(platform)
  const missing: string[] = []
  if (!config.clientId) {
    missing.push(
      platform === "INSTAGRAM"
        ? "SOCIAL_INSTAGRAM_CLIENT_ID or SOCIAL_INSTAGRAM_APP_ID"
        : "SOCIAL_TIKTOK_CLIENT_KEY"
    )
  }
  if (!config.clientSecret) {
    missing.push(
      platform === "INSTAGRAM"
        ? "SOCIAL_INSTAGRAM_CLIENT_SECRET or SOCIAL_INSTAGRAM_APP_SECRET"
        : "SOCIAL_TIKTOK_CLIENT_SECRET"
    )
  }
  if (!getStateSecret()) {
    missing.push("SOCIAL_OAUTH_STATE_SECRET (or NEXTAUTH_SECRET)")
  }
  return missing
}

export function resolveOauthReturnPath(ownerType: SocialOwnerType, explicitPath: string | null) {
  if (explicitPath) return sanitizeReturnPath(explicitPath)
  return ownerType === "TEACHER" ? "/teacher/social" : "/studio/marketing/social"
}

/**
 * Where Instagram/TikTok send the owner back to. The configured override is only used when it is
 * for the site the owner is on (see resolveSocialCallbackUrl); otherwise the owner's own site.
 */
export function resolveCallbackUrl(request: NextRequest, platform: SocialPlatform) {
  const config = getProviderConfig(platform)
  return resolveSocialCallbackUrl({
    requestOrigin: request.nextUrl.origin,
    override: config.redirectUriOverride,
    platform,
  })
}

export function buildAuthorizeUrl(params: {
  platform: SocialPlatform
  request: NextRequest
  state: string
  redirectUri?: string
}) {
  const config = getProviderConfig(params.platform)
  const redirectUri = params.redirectUri || resolveCallbackUrl(params.request, params.platform)
  const url = new URL(config.authorizeUrl)

  if (params.platform === "INSTAGRAM") {
    url.searchParams.delete("enable_fb_login")
    url.searchParams.set("client_id", config.clientId)
    url.searchParams.set("redirect_uri", redirectUri)
    url.searchParams.set("scope", config.defaultScopes)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("state", params.state)
    return url.toString()
  }

  url.searchParams.set("client_key", config.clientId)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("scope", config.defaultScopes)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("state", params.state)
  return url.toString()
}

type InstagramTokenResponse = {
  access_token: string
  user_id?: number | string
  token_type?: string
  expires_in?: number
}

type InstagramProfileResponse = {
  user_id?: number | string
  id?: string
  username?: string
  name?: string
  account_type?: string
  profile_picture_url?: string
  profile_pic?: string
  followers_count?: number | string
  follower_count?: number | string
  follows_count?: number | string
  media_count?: number | string
}

type InstagramProfileAttemptResult =
  | { ok: true; profile: InstagramProfileResponse }
  | { ok: false; message: string }

type TikTokTokenResponse = {
  access_token: string
  expires_in?: number
  refresh_token?: string
  refresh_expires_in?: number
  open_id?: string
  scope?: string
}

type TikTokProfileResponse = {
  data?: {
    user?: {
      open_id?: string
      union_id?: string
      avatar_url?: string
      display_name?: string
      username?: string
      follower_count?: number
      following_count?: number
      likes_count?: number
      video_count?: number
    }
  }
}

function safeNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

async function readProviderErrorMessage(response: Response, fallback: string) {
  const responseText = await response.text().catch(() => "")
  if (!responseText) return fallback

  try {
    const parsed = JSON.parse(responseText) as {
      error_message?: string
      error_description?: string
      error?: string | { message?: string; error_user_msg?: string }
    }

    if (typeof parsed.error_message === "string" && parsed.error_message.trim()) {
      return `${fallback}: ${parsed.error_message.trim()}`
    }

    if (typeof parsed.error_description === "string" && parsed.error_description.trim()) {
      return `${fallback}: ${parsed.error_description.trim()}`
    }

    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return `${fallback}: ${parsed.error.trim()}`
    }

    if (parsed.error && typeof parsed.error === "object") {
      const providerMessage = parsed.error.error_user_msg || parsed.error.message
      if (typeof providerMessage === "string" && providerMessage.trim()) {
        return `${fallback}: ${providerMessage.trim()}`
      }
    }
  } catch {
    const compactText = responseText.replace(/\s+/g, " ").trim()
    if (compactText) {
      return `${fallback}: ${compactText.slice(0, 240)}`
    }
  }

  return fallback
}

async function fetchInstagramProfileAttempt(params: {
  url: URL
  fields: string
  accessToken: string
  authStyle: "bearer" | "query"
}): Promise<InstagramProfileAttemptResult> {
  const profileUrl = new URL(params.url.toString())
  profileUrl.searchParams.set("fields", params.fields)

  const requestUrl =
    params.authStyle === "query"
      ? (() => {
          profileUrl.searchParams.set("access_token", params.accessToken)
          return profileUrl.toString()
        })()
      : profileUrl.toString()

  const response = await fetch(requestUrl, {
    method: "GET",
    headers:
      params.authStyle === "bearer"
        ? {
            Accept: "application/json",
            Authorization: `Bearer ${params.accessToken}`,
          }
        : { Accept: "application/json" },
  })

  if (!response.ok) {
    return {
      ok: false,
      message: await readProviderErrorMessage(
        response,
        `Instagram profile fetch failed (${response.status})`
      ),
    }
  }

  return {
    ok: true,
    profile: (await response.json()) as InstagramProfileResponse,
  }
}

function resolveInstagramGraphBaseUrl() {
  const baseUrl = process.env.SOCIAL_INSTAGRAM_GRAPH_API_BASE_URL || "https://graph.instagram.com"
  const normalizedBase = baseUrl.replace(/\/+$/, "")
  const graphVersion = process.env.SOCIAL_INSTAGRAM_GRAPH_VERSION || "v23.0"
  if (/\/v\d+\.\d+$/.test(normalizedBase)) {
    return normalizedBase
  }
  return `${normalizedBase}/${graphVersion}`
}

function buildInstagramGraphUrl(path: string) {
  return new URL(`${resolveInstagramGraphBaseUrl()}/${path.replace(/^\/+/, "")}`)
}

function resolveInstagramGraphOrigin() {
  const baseUrl = process.env.SOCIAL_INSTAGRAM_GRAPH_API_BASE_URL || "https://graph.instagram.com"
  return baseUrl.replace(/\/+$/, "").replace(/\/v\d+\.\d+$/, "")
}

function buildInstagramGraphUrlWithoutVersion(path: string) {
  return new URL(`${resolveInstagramGraphOrigin()}/${path.replace(/^\/+/, "")}`)
}

type SocialOauthAccountData = {
  platformUserId: string
  username: string
  displayName: string | null
  profilePicture: string | null
  followerCount: number
  followingCount: number
  postsCount: number
  accessToken: string
  refreshToken: string | null
  tokenExpiresAt: Date | null
  /** Other ids Instagram used for this person at login (kept so Meta's callbacks can be matched). */
  loginUserIds?: string[]
}

function buildInstagramLongLivedTokenUrl() {
  return process.env.SOCIAL_INSTAGRAM_LONG_LIVED_TOKEN_URL || "https://graph.instagram.com/access_token"
}

function parseInstagramProfileData(profile: InstagramProfileResponse, platformUserIdFallback: string) {
  const platformUserId = String(profile.user_id || profile.id || platformUserIdFallback).trim()
  const username = String(profile.username || "").trim()

  if (!platformUserId || !username) {
    return null
  }

  return {
    platformUserId,
    username,
    displayName: profile.name || username,
    profilePicture: profile.profile_picture_url || profile.profile_pic || null,
    followerCount: safeNumber(profile.followers_count || profile.follower_count),
    followingCount: safeNumber(profile.follows_count),
    postsCount: safeNumber(profile.media_count),
  }
}

async function fetchInstagramProfile(accessToken: string, platformUserIdFallback: string) {
  const authStyles: Array<"bearer" | "query"> = ["bearer", "query"]
  const requiredAttempts = [
    {
      label: "me user_id,username",
      url: buildInstagramGraphUrlWithoutVersion("me"),
      fields: "user_id,username",
    },
    {
      label: "versioned me user_id,username",
      url: buildInstagramGraphUrl("me"),
      fields: "user_id,username",
    },
    {
      label: "me id,username",
      url: buildInstagramGraphUrlWithoutVersion("me"),
      fields: "id,username",
    },
    {
      label: "versioned me id,username",
      url: buildInstagramGraphUrl("me"),
      fields: "id,username",
    },
  ]

  const debugFailures: string[] = []
  let baseProfile: ReturnType<typeof parseInstagramProfileData> | null = null

  for (const attempt of requiredAttempts) {
    for (const authStyle of authStyles) {
      const result = await fetchInstagramProfileAttempt({
        url: attempt.url,
        fields: attempt.fields,
        accessToken,
        authStyle,
      })

      if (!result.ok) {
        debugFailures.push(`${attempt.label} via ${authStyle}: ${result.message}`)
        continue
      }

      const parsed = parseInstagramProfileData(result.profile, platformUserIdFallback)
      if (!parsed) {
        debugFailures.push(
          `${attempt.label} via ${authStyle}: Instagram profile response did not include a professional account id and username`
        )
        continue
      }

      baseProfile = parsed
      break
    }

    if (baseProfile) {
      break
    }
  }

  if (!baseProfile) {
    const attemptDetails = debugFailures
      .slice(0, 6)
      .map((failure, index) => `profile attempt ${index + 1}: ${failure}`)

    throw new SocialOauthError(
      "Instagram profile fetch failed. Meta accepted the login, but did not return a usable Instagram API profile for this account.",
      [
        `profile fetch graph origin: ${resolveInstagramGraphOrigin()}`,
        `profile fetch graph base: ${resolveInstagramGraphBaseUrl()}`,
        "likely cause: this specific Instagram account is not fully eligible for the Instagram API with Instagram Login, even if it appears professional in the Instagram app",
        ...attemptDetails,
      ]
    )
  }

  const enrichmentAttempts = [
    {
      url: buildInstagramGraphUrlWithoutVersion("me"),
      fields: "user_id,username,name,profile_picture_url,media_count",
    },
    {
      url: buildInstagramGraphUrl("me"),
      fields: "user_id,username,name,profile_picture_url,media_count",
    },
    {
      url: buildInstagramGraphUrlWithoutVersion("me"),
      fields: "id,username,account_type,media_count",
    },
    {
      url: buildInstagramGraphUrl("me"),
      fields: "id,username,account_type,media_count",
    },
    ...(platformUserIdFallback
      ? [
          {
            url: buildInstagramGraphUrlWithoutVersion(platformUserIdFallback),
            fields: "id,username,profile_pic,follower_count",
          },
          {
            url: buildInstagramGraphUrl(platformUserIdFallback),
            fields: "id,username,profile_pic,follower_count",
          },
        ]
      : []),
  ]

  for (const attempt of enrichmentAttempts) {
    for (const authStyle of authStyles) {
      const result = await fetchInstagramProfileAttempt({
        url: attempt.url,
        fields: attempt.fields,
        accessToken,
        authStyle,
      })

      if (!result.ok) {
        continue
      }

      const parsed = parseInstagramProfileData(result.profile, baseProfile.platformUserId)
      if (!parsed) {
        continue
      }

      return {
        ...baseProfile,
        displayName: parsed.displayName || baseProfile.displayName,
        profilePicture: parsed.profilePicture || baseProfile.profilePicture,
        followerCount: parsed.followerCount || baseProfile.followerCount,
        followingCount: parsed.followingCount || baseProfile.followingCount,
        postsCount: parsed.postsCount || baseProfile.postsCount,
      }
    }
  }

  return baseProfile
}

export async function exchangeInstagramCode(
  request: NextRequest,
  code: string,
  authorizeRedirectUri?: string | null
): Promise<SocialOauthAccountData> {
  const config = getProviderConfig("INSTAGRAM")
  // The token exchange must repeat the exact address the login started with.
  const redirectUri = authorizeRedirectUri || resolveCallbackUrl(request, "INSTAGRAM")

  const tokenPayload = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code,
  })

  const tokenResponse = await fetch(config.tokenUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: tokenPayload.toString(),
  })

  if (!tokenResponse.ok) {
    throw new Error(
      await readProviderErrorMessage(
        tokenResponse,
        `Instagram token exchange failed (${tokenResponse.status})`
      )
    )
  }

  const tokenData = (await tokenResponse.json()) as InstagramTokenResponse
  if (!tokenData.access_token) {
    throw new Error("Instagram token exchange did not return an access token")
  }

  let accessToken = tokenData.access_token
  let expiresInSeconds = safeNumber(tokenData.expires_in)
  const platformUserIdFromToken = String(tokenData.user_id || "").trim()

  const longLivedUrl = new URL(buildInstagramLongLivedTokenUrl())
  longLivedUrl.searchParams.set("grant_type", "ig_exchange_token")
  longLivedUrl.searchParams.set("client_secret", config.clientSecret)
  longLivedUrl.searchParams.set("access_token", accessToken)

  try {
    const longLivedResponse = await fetch(longLivedUrl.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })
    if (longLivedResponse.ok) {
      const longLivedData = (await longLivedResponse.json()) as InstagramTokenResponse
      if (longLivedData.access_token) {
        accessToken = longLivedData.access_token
      }
      if (longLivedData.expires_in) {
        expiresInSeconds = safeNumber(longLivedData.expires_in)
      }
    }
  } catch {
    // Keep the short-lived token if the extension step fails.
  }

  const profile = await fetchInstagramProfile(accessToken, platformUserIdFromToken)

  const tokenExpiresAt =
    expiresInSeconds > 0 ? new Date(Date.now() + expiresInSeconds * 1000) : null

  return {
    platformUserId: profile.platformUserId,
    username: profile.username,
    displayName: profile.displayName,
    profilePicture: profile.profilePicture,
    followerCount: profile.followerCount,
    followingCount: profile.followingCount,
    postsCount: profile.postsCount,
    accessToken,
    refreshToken: null,
    tokenExpiresAt,
    loginUserIds: [platformUserIdFromToken].filter((id) => id && id !== profile.platformUserId),
  }
}

export async function exchangeTikTokCode(
  request: NextRequest,
  code: string,
  authorizeRedirectUri?: string | null
): Promise<SocialOauthAccountData> {
  const config = getProviderConfig("TIKTOK")
  const redirectUri = authorizeRedirectUri || resolveCallbackUrl(request, "TIKTOK")

  const payload = new URLSearchParams({
    client_key: config.clientId,
    client_secret: config.clientSecret,
    code,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  })

  const tokenResponse = await fetch(config.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: payload.toString(),
  })

  if (!tokenResponse.ok) {
    throw new Error(`TikTok token exchange failed (${tokenResponse.status})`)
  }

  const tokenData = (await tokenResponse.json()) as TikTokTokenResponse
  if (!tokenData.access_token) {
    throw new Error("TikTok token response missing access_token")
  }

  const profileResponse = await fetch(
    "https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,avatar_url,display_name,username,follower_count,following_count,likes_count,video_count",
    {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
      },
    }
  )

  if (!profileResponse.ok) {
    throw new Error(`TikTok profile fetch failed (${profileResponse.status})`)
  }

  const profileData = (await profileResponse.json()) as TikTokProfileResponse
  const profile = profileData.data?.user
  if (!profile?.open_id) {
    throw new Error("TikTok profile response missing open_id")
  }

  return {
    platformUserId: profile.open_id,
    username: profile.username || `tiktok_${profile.open_id.slice(-6)}`,
    displayName: profile.display_name || profile.username || null,
    profilePicture: profile.avatar_url || null,
    followerCount: safeNumber(profile.follower_count),
    followingCount: safeNumber(profile.following_count),
    postsCount: safeNumber(profile.video_count),
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || null,
    tokenExpiresAt: new Date(Date.now() + safeNumber(tokenData.expires_in || 3600) * 1000),
  }
}

import { createHmac, timingSafeEqual } from "node:crypto"
import type { NextRequest } from "next/server"

export type SocialPlatform = "INSTAGRAM" | "TIKTOK"
export type SocialOwnerType = "STUDIO" | "TEACHER"

type SocialOauthStatePayload = {
  userId: string
  studioId: string
  teacherId: string | null
  ownerType: SocialOwnerType
  platform: SocialPlatform
  returnPath: string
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
  configId?: string
}

export function getProviderConfig(platform: SocialPlatform): ProviderConfig {
  if (platform === "INSTAGRAM") {
    const graphVersion = process.env.SOCIAL_INSTAGRAM_GRAPH_VERSION || "v23.0"
    return {
      clientId: process.env.SOCIAL_INSTAGRAM_CLIENT_ID || process.env.SOCIAL_INSTAGRAM_APP_ID || "",
      clientSecret: process.env.SOCIAL_INSTAGRAM_CLIENT_SECRET || process.env.SOCIAL_INSTAGRAM_APP_SECRET || "",
      authorizeUrl: process.env.SOCIAL_INSTAGRAM_AUTHORIZE_URL || `https://www.facebook.com/${graphVersion}/dialog/oauth`,
      tokenUrl: process.env.SOCIAL_INSTAGRAM_TOKEN_URL || `https://graph.facebook.com/${graphVersion}/oauth/access_token`,
      defaultScopes:
        process.env.SOCIAL_INSTAGRAM_SCOPES ||
        "pages_show_list,instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments",
      redirectUriOverride: process.env.SOCIAL_INSTAGRAM_REDIRECT_URI,
      configId: process.env.SOCIAL_INSTAGRAM_FACEBOOK_CONFIG_ID || "",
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

export function resolveCallbackUrl(request: NextRequest, platform: SocialPlatform) {
  const config = getProviderConfig(platform)
  if (config.redirectUriOverride) return config.redirectUriOverride
  return `${request.nextUrl.origin}/api/social-media/oauth/callback/${platform.toLowerCase()}`
}

export function buildAuthorizeUrl(params: {
  platform: SocialPlatform
  request: NextRequest
  state: string
}) {
  const config = getProviderConfig(params.platform)
  const redirectUri = resolveCallbackUrl(params.request, params.platform)
  const url = new URL(config.authorizeUrl)

  if (params.platform === "INSTAGRAM") {
    url.searchParams.set("client_id", config.clientId)
    url.searchParams.set("redirect_uri", redirectUri)
    url.searchParams.set("scope", config.defaultScopes)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("response_mode", "query")
    url.searchParams.set("state", params.state)
    if (config.configId) {
      url.searchParams.set("config_id", config.configId)
    }
    return url.toString()
  }

  url.searchParams.set("client_key", config.clientId)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("scope", config.defaultScopes)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("state", params.state)
  return url.toString()
}

type MetaGraphTokenResponse = {
  access_token: string
  token_type?: string
  expires_in?: number
}

type InstagramGraphManagedAccountsResponse = {
  data?: Array<{
    id?: string
    name?: string
    access_token?: string
    instagram_business_account?: {
      id?: string
      username?: string
      name?: string
      profile_picture_url?: string
      followers_count?: number | string
      follows_count?: number | string
      media_count?: number | string
    }
  }>
}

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

function buildInstagramGraphUrl(path: string) {
  const baseUrl = process.env.SOCIAL_INSTAGRAM_GRAPH_API_BASE_URL || "https://graph.facebook.com"
  const normalizedBase = baseUrl.replace(/\/+$/, "")
  const graphVersion = process.env.SOCIAL_INSTAGRAM_GRAPH_VERSION || "v23.0"
  return new URL(`${normalizedBase}/${graphVersion}/${path.replace(/^\/+/, "")}`)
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
}

export async function exchangeInstagramCode(request: NextRequest, code: string): Promise<SocialOauthAccountData[]> {
  const config = getProviderConfig("INSTAGRAM")
  const redirectUri = resolveCallbackUrl(request, "INSTAGRAM")

  const tokenUrl = new URL(config.tokenUrl)
  tokenUrl.searchParams.set("client_id", config.clientId)
  tokenUrl.searchParams.set("client_secret", config.clientSecret)
  tokenUrl.searchParams.set("redirect_uri", redirectUri)
  tokenUrl.searchParams.set("code", code)
  tokenUrl.searchParams.set("grant_type", "authorization_code")

  const tokenResponse = await fetch(tokenUrl.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
  })

  if (!tokenResponse.ok) {
    throw new Error(`Instagram token exchange failed (${tokenResponse.status})`)
  }

  const tokenData = (await tokenResponse.json()) as MetaGraphTokenResponse
  if (!tokenData.access_token) {
    throw new Error("Instagram token exchange did not return an access token")
  }

  let accessToken = tokenData.access_token
  let expiresInSeconds = safeNumber(tokenData.expires_in)

  const longLivedUrl = new URL(config.tokenUrl)
  longLivedUrl.searchParams.set("grant_type", "fb_exchange_token")
  longLivedUrl.searchParams.set("client_id", config.clientId)
  longLivedUrl.searchParams.set("client_secret", config.clientSecret)
  longLivedUrl.searchParams.set("fb_exchange_token", accessToken)

  try {
    const longLivedResponse = await fetch(longLivedUrl.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })
    if (longLivedResponse.ok) {
      const longLivedData = (await longLivedResponse.json()) as MetaGraphTokenResponse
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

  const managedAccountsUrl = buildInstagramGraphUrl("me/accounts")
  managedAccountsUrl.searchParams.set(
    "fields",
    "id,name,access_token,instagram_business_account{id,username,name,profile_picture_url,followers_count,follows_count,media_count}"
  )
  managedAccountsUrl.searchParams.set("limit", "200")
  managedAccountsUrl.searchParams.set("access_token", accessToken)

  const managedAccountsResponse = await fetch(managedAccountsUrl.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
  })

  if (!managedAccountsResponse.ok) {
    throw new Error(`Instagram managed account fetch failed (${managedAccountsResponse.status})`)
  }

  const managedAccounts = (await managedAccountsResponse.json()) as InstagramGraphManagedAccountsResponse
  const tokenExpiresAt =
    expiresInSeconds > 0 ? new Date(Date.now() + expiresInSeconds * 1000) : null

  const connectedAccounts = (managedAccounts.data || [])
    .map<SocialOauthAccountData | null>((page) => {
      const instagramAccount = page.instagram_business_account
      if (!instagramAccount?.id || !instagramAccount.username) {
        return null
      }

      return {
        platformUserId: instagramAccount.id,
        username: instagramAccount.username,
        displayName: instagramAccount.name || page.name || instagramAccount.username,
        profilePicture: instagramAccount.profile_picture_url || null,
        followerCount: safeNumber(instagramAccount.followers_count),
        followingCount: safeNumber(instagramAccount.follows_count),
        postsCount: safeNumber(instagramAccount.media_count),
        accessToken: page.access_token || accessToken,
        refreshToken: null,
        tokenExpiresAt,
      }
    })
    .filter((account): account is SocialOauthAccountData => account !== null)

  if (connectedAccounts.length === 0) {
    throw new Error("No Instagram professional accounts were found on pages managed by this user")
  }

  const uniqueAccounts = new Map<string, SocialOauthAccountData>()
  for (const account of connectedAccounts) {
    uniqueAccounts.set(account.platformUserId, account)
  }

  return [...uniqueAccounts.values()]
}

export async function exchangeTikTokCode(request: NextRequest, code: string): Promise<SocialOauthAccountData> {
  const config = getProviderConfig("TIKTOK")
  const redirectUri = resolveCallbackUrl(request, "TIKTOK")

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

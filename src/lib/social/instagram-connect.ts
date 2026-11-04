// Rules for connecting a studio's (or teacher's) Instagram account, kept free of Next.js and the
// database so they can be tested on their own:
//   1. which web address Instagram sends the owner back to after logging in,
//   2. which sites may connect at all (www, staging and local copies; never a branch preview),
//   3. turning Meta's raw error texts into plain words for the owner.

export const INSTAGRAM_CONNECT_SITES = ["www.thecurrent.app", "staging.thecurrent.app"] as const

export const INSTAGRAM_CONNECT_PREVIEW_MESSAGE =
  "Instagram can only be connected on www.thecurrent.app or staging.thecurrent.app. Open this page there and press Connect again."

// Addresses that are the same site under another name. thecurrent.app forwards to www, and a local
// dev server answers on both localhost and 127.0.0.1.
const HOST_ALIASES: string[][] = [
  ["thecurrent.app", "www.thecurrent.app"],
  ["localhost", "127.0.0.1"],
]

function safeUrl(value: string | null | undefined) {
  const trimmed = String(value ?? "")
    .trim()
    .replace(/(?:\\[nr])+$/, "")
    .trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== "https:" && url.protocol !== "http:") return null
    return url
  } catch {
    return null
  }
}

function isLocalHost(hostname: string) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1" ||
    hostname.endsWith(".localhost")
  )
}

/** True for www, staging and local copies of CURRENT: the only places Instagram may be connected. */
export function isInstagramConnectSite(origin: string | null | undefined) {
  const url = safeUrl(origin)
  if (!url) return false
  const hostname = url.hostname.toLowerCase()
  if (isLocalHost(hostname)) return true
  if (url.protocol !== "https:") return false
  return hostname === "thecurrent.app" || (INSTAGRAM_CONNECT_SITES as readonly string[]).includes(hostname)
}

/** Same scheme, same port and the same host (or a known alias of it). */
export function isSameSite(a: string | null | undefined, b: string | null | undefined) {
  const left = safeUrl(a)
  const right = safeUrl(b)
  if (!left || !right) return false
  if (left.origin === right.origin) return true
  if (left.protocol !== right.protocol || left.port !== right.port) return false
  const leftHost = left.hostname.toLowerCase()
  const rightHost = right.hostname.toLowerCase()
  return HOST_ALIASES.some((group) => group.includes(leftHost) && group.includes(rightHost))
}

/**
 * The address Instagram returns the owner to. The configured override (one value shared by every
 * Vercel copy) is only used when it points at the site the owner is on; otherwise the owner's own
 * site is used, so a preview can never hand its login to the live site or the other way round.
 */
export function resolveSocialCallbackUrl(params: {
  requestOrigin: string
  override?: string | null
  platform: "INSTAGRAM" | "TIKTOK"
}) {
  const override = safeUrl(params.override)
  if (override && isSameSite(override.origin, params.requestOrigin)) {
    return override.toString()
  }
  const origin = safeUrl(params.requestOrigin)?.origin ?? params.requestOrigin.replace(/\/+$/, "")
  return `${origin}/api/social-media/oauth/callback/${params.platform.toLowerCase()}`
}

export type CallbackOriginCheck = { ok: true } | { ok: false; reason: "missing" | "different_site" }

/**
 * Instagram sends the owner back to exactly the address the login started with. If the address in
 * the signed state is for a different site than the one now answering, the login belongs to another
 * copy of CURRENT (a preview, staging or live) and must not be saved here.
 */
export function checkCallbackOrigin(params: { authorizeRedirectUri: string | null | undefined; callbackOrigin: string }): CallbackOriginCheck {
  const started = safeUrl(params.authorizeRedirectUri)
  if (!started) return { ok: false, reason: "missing" }
  const answering = safeUrl(params.callbackOrigin)
  if (!answering || started.origin !== answering.origin) return { ok: false, reason: "different_site" }
  return { ok: true }
}

export const CALLBACK_ORIGIN_MESSAGES: Record<"missing" | "different_site", string> = {
  missing: "That Instagram login link has expired. Press Connect again.",
  different_site:
    "That Instagram login started on a different copy of CURRENT, so nothing was saved. Press Connect again on this page.",
}

// ---------------------------------------------------------------------------------------------
// Who may connect, and for whom

type ConnectUser = { id?: string | null; role?: string | null; studioId?: string | null; teacherId?: string | null }
type ConnectState = { userId: string; studioId: string; teacherId: string | null; ownerType: "STUDIO" | "TEACHER" }

/**
 * Studio accounts: the studio owner only (CURRENT support signed in as the owner counts). Teacher
 * accounts: the teacher themselves. Nobody else (instructors for the studio, HQ, sales) may connect.
 */
export function canConnectSocialAccount(user: ConnectUser | null | undefined, ownerType: "STUDIO" | "TEACHER") {
  if (!user?.id || !user.studioId) return false
  if (ownerType === "TEACHER") return Boolean(user.teacherId)
  return user.role === "OWNER" && !user.teacherId
}

/**
 * The login can only be saved for the person who pressed Connect, for the same studio (or teacher)
 * they pressed it for, and only while they still have the right to connect. The state is signed, so
 * these ids can't be edited; this check stops a login landing in someone else's session or studio.
 */
export function checkConnectSession(user: ConnectUser | null | undefined, state: ConnectState) {
  if (!user?.id || user.id !== state.userId) return false
  if (user.studioId !== state.studioId) return false
  if (state.ownerType === "TEACHER" && (!state.teacherId || user.teacherId !== state.teacherId)) return false
  return canConnectSocialAccount(user, state.ownerType)
}

// ---------------------------------------------------------------------------------------------
// Plain-word errors

export type InstagramConnectErrorCode =
  | "not_tester"
  | "personal_account"
  | "cancelled"
  | "wrong_address"
  | "login_expired"
  | "off_meta_activity"
  | "already_connected_elsewhere"
  | "studio_has_account"
  | "preview_site"
  | "different_site"
  | "unknown"

export const INSTAGRAM_CONNECT_ERRORS: Record<Exclude<InstagramConnectErrorCode, "unknown">, string> = {
  not_tester: "This Instagram account isn't approved for CURRENT yet. Ask CURRENT to add it — it takes a minute.",
  personal_account:
    "Switch your Instagram to a Professional account first: Settings > Account type and tools. Then press Connect again.",
  cancelled: "Instagram login was cancelled, so nothing changed. Press Connect when you're ready.",
  wrong_address:
    "Instagram isn't set up to return to this web address yet. Connect from www.thecurrent.app, or ask CURRENT to check the Instagram settings.",
  login_expired: "The Instagram login took too long. Press Connect again.",
  off_meta_activity:
    "Instagram blocked the login because \"future activity off Meta technologies\" is turned off for this account. Turn it on in Instagram: Accounts Center > Your information and permissions > Your activity off Meta technologies > Manage future activity. Then press Connect again.",
  already_connected_elsewhere:
    "This Instagram account is already connected to another CURRENT account. Disconnect it there first, or ask CURRENT for help.",
  studio_has_account:
    "This studio already has a different Instagram account connected. Disconnect it on Tools & Automation first, then connect the new one.",
  preview_site: INSTAGRAM_CONNECT_PREVIEW_MESSAGE,
  different_site: CALLBACK_ORIGIN_MESSAGES.different_site,
}

const FRIENDLY_TEXTS = new Set<string>([...Object.values(INSTAGRAM_CONNECT_ERRORS), ...Object.values(CALLBACK_ORIGIN_MESSAGES)])

/**
 * Turns whatever Meta (or our callback) said into one plain sentence for the owner. Already-plain
 * sentences come back unchanged, so this can safely run on the server and again in the browser.
 */
export function describeInstagramConnectError(raw: string | null | undefined): { code: InstagramConnectErrorCode; message: string } {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim()
  if (FRIENDLY_TEXTS.has(text)) {
    const code = (Object.entries(INSTAGRAM_CONNECT_ERRORS).find(([, value]) => value === text)?.[0] ?? "unknown") as InstagramConnectErrorCode
    return { code, message: text }
  }
  const lowered = text.toLowerCase()

  if (/future activity|off meta technologies|activity history off meta/.test(lowered)) {
    return { code: "off_meta_activity", message: INSTAGRAM_CONNECT_ERRORS.off_meta_activity }
  }
  // Checked before "not a tester": a personal account can also fail the profile call.
  if (
    /\bpersonal account\b|account_type[^a-z]*personal|not (?:a |an )?(?:instagram )?(?:business|professional|creator)|(?:business|professional|creator) accounts? (?:only|required)|must be (?:a |an )?(?:business|professional|creator)/.test(
      lowered
    )
  ) {
    return { code: "personal_account", message: INSTAGRAM_CONNECT_ERRORS.personal_account }
  }
  if (
    /unsupported request - method type: get|insufficient developer role|instagram profile fetch failed|not (?:an? )?(?:instagram )?tester|application does not have permission|user is not (?:a )?test user/.test(
      lowered
    )
  ) {
    return { code: "not_tester", message: INSTAGRAM_CONNECT_ERRORS.not_tester }
  }
  if (/access_denied|user_denied|user denied|user cancel/.test(lowered)) {
    return { code: "cancelled", message: INSTAGRAM_CONNECT_ERRORS.cancelled }
  }
  if (/redirect_uri|redirect uri|redirect url/.test(lowered)) {
    return { code: "wrong_address", message: INSTAGRAM_CONNECT_ERRORS.wrong_address }
  }
  if (/authorization code has been used|code has expired|code has been used|invalid or expired oauth state|session expired|expired/.test(lowered)) {
    return { code: "login_expired", message: INSTAGRAM_CONNECT_ERRORS.login_expired }
  }

  return {
    code: "unknown",
    message: text
      ? "Instagram didn't let us connect this account. Please press Connect again; if it keeps happening, send CURRENT the technical details below."
      : "Instagram didn't finish connecting. Please press Connect again.",
  }
}

// ---------------------------------------------------------------------------------------------
// Connection health shown to the owner and to CURRENT staff

export type InstagramLoginState = "ok" | "renewing_soon" | "expired" | "test_mode" | "disconnected"

const DAY_MS = 24 * 3600 * 1000

/**
 * Long-lived Instagram logins last 60 days. The stories job renews every login (studio and teacher)
 * once it is a day old and within 45 days of running out, so a login closer than 7 days to its end
 * means renewals have been failing.
 */
export function instagramLoginState(params: {
  isActive: boolean
  isTestLogin: boolean
  tokenExpiresAt: Date | string | null
  now?: Date
}): InstagramLoginState {
  if (!params.isActive) return "disconnected"
  if (params.isTestLogin) return "test_mode"
  if (!params.tokenExpiresAt) return "ok"
  const expires = new Date(params.tokenExpiresAt).getTime()
  const now = (params.now ?? new Date()).getTime()
  if (!Number.isFinite(expires)) return "ok"
  if (expires <= now) return "expired"
  if (expires - now < 7 * DAY_MS) return "renewing_soon"
  return "ok"
}

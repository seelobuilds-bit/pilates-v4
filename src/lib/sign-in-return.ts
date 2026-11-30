/**
 * Where a signed-out owner, teacher or CURRENT team member is sent, and how they get back to the
 * page they wanted once they have signed in again.
 *
 * No imports on purpose: the middleware, the sign-in page and the server all read this file.
 */

export const SIGN_IN_PATH = "/login"
/** The page to go back to after signing in (only ever a path inside the dashboards). */
export const SIGN_IN_RETURN_PARAM = "callbackUrl"
/** Set when a sign-in stopped working (for example the studio it belonged to was removed). */
export const SIGN_IN_ENDED_PARAM = "ended"
/** The middleware passes the page's own address to the server in this header. */
export const PAGE_PATH_HEADER = "x-current-page-path"

/** Each kind of sign-in has one dashboard; a return address must sit inside it. */
export const DASHBOARD_AREA_BY_ROLE: Record<string, string> = {
  OWNER: "/studio",
  TEACHER: "/teacher",
  HQ_ADMIN: "/hq",
  SALES_AGENT: "/sales",
}

export const DASHBOARD_AREAS = Object.values(DASHBOARD_AREA_BY_ROLE)

function pathOnly(value: string) {
  return value.split(/[?#]/)[0]
}

function isInside(path: string, area: string) {
  return path === area || path.startsWith(`${area}/`)
}

export function isDashboardPath(pathname: string) {
  return DASHBOARD_AREAS.some((area) => isInside(pathname, area))
}

/**
 * A return address we are willing to follow: a path on this site, inside one of the dashboards.
 * Anything else (another site, "//host", odd characters) is dropped, so a crafted sign-in link
 * can never send someone elsewhere.
 */
export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const value = raw.trim()
  if (!value || value.length > 2000) return null
  if (!value.startsWith("/") || value.startsWith("//")) return null
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null
  return isDashboardPath(pathOnly(value)) ? value : null
}

/** The return address, but only when it sits inside the dashboard this person may open. */
export function returnPathForRole(raw: unknown, role: string | null | undefined): string | null {
  const safe = safeReturnPath(raw)
  const area = role ? DASHBOARD_AREA_BY_ROLE[role] : undefined
  if (!safe || !area) return null
  return isInside(pathOnly(safe), area) ? safe : null
}

export function buildSignInPath(options: { returnTo?: string | null; ended?: boolean } = {}) {
  const params = new URLSearchParams()
  if (options.ended) params.set(SIGN_IN_ENDED_PARAM, "1")
  const returnTo = safeReturnPath(options.returnTo)
  if (returnTo) params.set(SIGN_IN_RETURN_PARAM, returnTo)
  const query = params.toString()
  return query ? `${SIGN_IN_PATH}?${query}` : SIGN_IN_PATH
}

/** next-auth's sign-in cookie, with or without the secure prefix, whole or split into parts. */
export function isSessionCookieName(name: string) {
  return /^(?:__Secure-)?next-auth\.session-token(?:\.\d+)?$/.test(name)
}

// Browser-safe: the studio pages import from here, so no Node-only modules.

/** Every member's own refer a friend link (/r/CODE on the app) is stored and counted as this one path. */
export const TRACKED_REFERRAL_LINK_PATH = "/r"

function sameSite(left: string, right: string) {
  return left.replace(/^www\./, "") === right.replace(/^www\./, "")
}

/**
 * The clicked link as it is stored and grouped: no query string, no fragment.
 * Per-recipient tokens (unsubscribe, account set-up, booking hand-off) live in
 * the query string, so dropping it keeps them out of the table and lets the same
 * link count as one link across every recipient. A personal refer a friend link on
 * the app (options.appBaseUrl) carries its token in the path (/r/CODE, with the
 * member's name), so it is stored as one /r link too.
 */
export function normalizeTrackedLink(raw: unknown, options: { appBaseUrl?: string | null } = {}): string | null {
  if (typeof raw !== "string") return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null

  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : ""
  const host = url.host.toLowerCase()
  if (options.appBaseUrl && /^\/r\/[^/]+$/.test(path)) {
    let appHost = ""
    try {
      appHost = new URL(options.appBaseUrl).host.toLowerCase()
    } catch {
      appHost = ""
    }
    if (appHost && sameSite(host, appHost)) return `${url.protocol}//${host}${TRACKED_REFERRAL_LINK_PATH}`
  }
  return `${url.protocol}//${host}${path}`
}

export type EmailLinkClickSummaryRow = { link: string; people: number; clicks: number }

/** Short label for a table cell; the full link stays available as a title. */
export function describeTrackedLink(link: string) {
  try {
    const url = new URL(link)
    if (url.pathname === TRACKED_REFERRAL_LINK_PATH) return "Personal refer a friend links (each member's own)"
    const path = url.pathname === "/" ? "" : url.pathname
    return `${url.host}${path}`
  } catch {
    return link
  }
}

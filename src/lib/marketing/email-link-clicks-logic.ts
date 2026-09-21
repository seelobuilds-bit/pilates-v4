// Browser-safe: the studio pages import from here, so no Node-only modules.

/**
 * The clicked link as it is stored and grouped: no query string, no fragment.
 * Per-recipient tokens (unsubscribe, account set-up, booking hand-off) live in
 * the query string, so dropping it keeps them out of the table and lets the same
 * link count as one link across every recipient.
 */
export function normalizeTrackedLink(raw: unknown): string | null {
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
  return `${url.protocol}//${url.host.toLowerCase()}${path}`
}

export type EmailLinkClickSummaryRow = { link: string; people: number; clicks: number }

/** Short label for a table cell; the full link stays available as a title. */
export function describeTrackedLink(link: string) {
  try {
    const url = new URL(link)
    const path = url.pathname === "/" ? "" : url.pathname
    return `${url.host}${path}`
  } catch {
    return link
  }
}

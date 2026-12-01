// Links from outside that open this app: a scanned QR code for this studio
// (https://www.thecurrent.app/{studio}/q/{code}, see app.config.ts intentFilters and
// src/lib/app-links.ts on the website). The link is parsed in app/+native-intent.tsx, kept here
// until it can be shown (after sign-in if needed), and shown by useIncomingLinks().

export type IncomingLink =
  | { kind: "qr"; code: string }
  /** A special offer link of this studio (/{studio}/offer/{token} or /{studio}/book?offer={token}). */
  | { kind: "offer"; token: string; page: string }

const QR_CODE_PATTERN = /^[2-9a-hjkmnp-z]{8}$/
const OFFER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/

/** Hosts this app accepts links from: the live site, plus the API host the build talks to. */
export function incomingLinkHosts(apiBaseUrl: string) {
  const hosts = new Set(["www.thecurrent.app"])
  const match = /^https?:\/\/([^/?#]+)/i.exec(apiBaseUrl.trim())
  if (match) hosts.add(match[1].toLowerCase())
  return hosts
}

/**
 * Reads a link the phone handed to the app. Only https links on our own site whose path is this
 * studio's QR code or special offer are accepted; anything else is left to the normal router. No
 * URL class here: React Native's URL support is incomplete on device.
 */
export function parseIncomingLink(
  value: string | null | undefined,
  options: { studioSubdomain: string; hosts: ReadonlySet<string> }
): IncomingLink | null {
  const text = String(value || "").trim()
  const match = /^https:\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?/i.exec(text)
  if (!match) return null
  const host = match[1].toLowerCase()
  if (!options.hosts.has(host)) return null

  const segments = (match[2] || "/").split("/").filter(Boolean)
  const offerToken = segments.length === 3 && segments[1] === "offer"
    ? segments[2]
    : segments.length === 2 && segments[1] === "book" ? queryValue(match[3] || "", "offer") : null
  const isQr = segments.length === 3 && segments[1] === "q"
  if (!isQr && !(offerToken && OFFER_TOKEN_PATTERN.test(offerToken))) return null
  let studio: string
  try {
    studio = decodeURIComponent(segments[0]).toLowerCase()
  } catch {
    return null
  }
  if (!options.studioSubdomain || studio !== options.studioSubdomain.toLowerCase()) return null
  if (!isQr && offerToken) return { kind: "offer", token: offerToken, page: `https://${host}${match[2] || ""}${match[3] || ""}` }
  const code = segments[2].toLowerCase()
  return QR_CODE_PATTERN.test(code) ? { kind: "qr", code } : null
}

function queryValue(query: string, name: string) {
  for (const part of query.replace(/^\?/, "").split("&")) {
    const [key, raw = ""] = part.split("=")
    if (key !== name) continue
    try { return decodeURIComponent(raw.replace(/\+/g, " ")) } catch { return null }
  }
  return null
}

let pending: IncomingLink | null = null
const listeners = new Set<() => void>()

export function queueIncomingLink(link: IncomingLink) {
  pending = link
  listeners.forEach((listener) => listener())
}

export function peekIncomingLink() {
  return pending
}

export function takeIncomingLink() {
  const link = pending
  pending = null
  listeners.forEach((listener) => listener())
  return link
}

export function subscribeIncomingLinks(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

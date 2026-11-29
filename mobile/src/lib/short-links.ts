// Shows web addresses in a member's messages as short labels ("Booking link",
// "balancestudios.ie › book") instead of the full address. The same rules as the web inbox
// (src/lib/linkify.ts at the repo root, which this app cannot import) and the iPhone app
// (MemberLinkify.swift). Nothing here changes the stored message: it only decides how it is shown.

export type ShortLinkSegment =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string; label: string }

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"'` ‘’“”]+/gi
const MARKDOWN_LINK_PATTERN = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/gi
const TRAILING_PUNCTUATION = /[.,;:!?*_~]+$/
const MAX_LABEL_LENGTH = 40
const MAX_PATH_PART_LENGTH = 24

type ParsedAddress = { href: string; host: string; parts: string[] }

// Hermes has no dependable URL class, so the address is read by hand.
function parseAddress(raw: string): ParsedAddress | null {
  const candidate = /^www\./i.test(raw) ? `https://${raw}` : raw
  const match = /^(https?):\/\/([^/?#]+)([^?#]*)/i.exec(candidate)
  if (!match) return null
  const authority = match[2]
  // Addresses with a user name or password in them are a common phishing trick.
  if (authority.includes("@")) return null
  const host = authority.replace(/:\d+$/, "").toLowerCase()
  if (!host.includes(".") || !/^[a-z0-9.-]+$/.test(host)) return null
  const parts = match[3]
    .split("/")
    .map((part) => safeDecode(part).trim())
    .filter(Boolean)
  return { href: candidate, host, parts }
}

/** Only http and https addresses on a real domain are ever linked. Returns null for anything else. */
export function toSafeHref(raw: string): string | null {
  return parseAddress(raw)?.href ?? null
}

function trimAddress(raw: string) {
  let value = raw
  for (;;) {
    const before = value
    value = value.replace(TRAILING_PUNCTUATION, "")
    for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]] as const) {
      if (value.endsWith(close)) {
        const opens = value.split(open).length - 1
        const closes = value.split(close).length - 1
        if (closes > opens) value = value.slice(0, -1)
      }
    }
    if (value === before) return value
  }
}

function safeDecode(part: string) {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

// Path parts that read as noise: ids, tokens and long random strings.
function looksLikeCode(part: string) {
  if (part.length > MAX_PATH_PART_LENGTH) return true
  if (!/[a-z]{3,}/i.test(part)) return true
  if (/[^a-z0-9À-￿._ -]/i.test(part)) return true
  if (/^[0-9a-f-]{16,}$/i.test(part)) return true
  if (part.length >= 12 && /\d/.test(part) && /[a-z]/i.test(part) && !/[-_.]/.test(part)) return true
  return false
}

const OWN_HOST = /(^|\.)thecurrent\.app$/
const OWN_LINK_NAMES: [RegExp, string][] = [
  [/^(reset-password|reset)$/i, "Password reset link"],
  [/^(setup|set-up|activate|welcome)$/i, "Account set-up link"],
  [/^(checkout|pay|payment|payment-link|membership-link)$/i, "Payment link"],
  [/^(book|booking|class|classes|schedule|timetable|events?)$/i, "Booking link"],
  [/^(vault|videos?|courses?)$/i, "Video link"],
  [/^(gift|gifts|voucher|offer|offers|refer|referral)$/i, "Offer link"],
  [/^q$/i, "QR code link"],
  [/^(account|profile|portal)$/i, "Your account"],
]

function shorten(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

/** "balancestudios.ie › book" for https://www.balancestudios.ie/book?utm_source=x. */
export function describeLink(href: string): string {
  const parsed = parseAddress(href)
  if (!parsed) return shorten(href, MAX_LABEL_LENGTH)
  const host = parsed.host.replace(/^www\./, "")
  if (OWN_HOST.test(host)) {
    for (const [pattern, name] of OWN_LINK_NAMES) {
      if (parsed.parts.some((part) => pattern.test(part))) return name
    }
  }
  const first = parsed.parts[0]
  const readable = first && !looksLikeCode(first) ? first : null
  const label = readable ? `${host} › ${readable.replace(/\.(html?|php|aspx?)$/i, "")}` : host
  return shorten(label, MAX_LABEL_LENGTH)
}

function linkSegment(text: string, rawAddress: string, label?: string): ShortLinkSegment | null {
  const href = toSafeHref(rawAddress)
  if (!href) return null
  const cleanLabel = label?.trim()
  return { kind: "link", text, href, label: cleanLabel ? shorten(cleanLabel, 80) : describeLink(href) }
}

function pushText(segments: ShortLinkSegment[], text: string) {
  if (!text) return
  const last = segments[segments.length - 1]
  if (last?.kind === "text") last.text += text
  else segments.push({ kind: "text", text })
}

function splitBareAddresses(text: string, segments: ShortLinkSegment[]) {
  let cursor = 0
  const pattern = new RegExp(URL_PATTERN.source, "gi")
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const start = match.index
    const address = trimAddress(match[0])
    if (!address) continue
    const segment = linkSegment(address, address)
    if (!segment) continue
    pushText(segments, text.slice(cursor, start))
    segments.push(segment)
    cursor = start + address.length
  }
  pushText(segments, text.slice(cursor))
}

/** Splits message text into plain text and links. Joining every segment's text gives the input back. */
export function shortLinkSegments(text: string | null | undefined): ShortLinkSegment[] {
  if (!text) return []
  const segments: ShortLinkSegment[] = []
  let cursor = 0
  const pattern = new RegExp(MARKDOWN_LINK_PATTERN.source, "gi")
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const segment = linkSegment(match[0], match[2], match[1])
    if (!segment) continue
    splitBareAddresses(text.slice(cursor, match.index), segments)
    segments.push(segment)
    cursor = match.index + match[0].length
  }
  splitBareAddresses(text.slice(cursor), segments)
  return segments
}

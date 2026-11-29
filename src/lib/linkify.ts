// Finds web addresses in plain message text and gives each a short, friendly label, so a
// 300-character set-up or tracking link shows as "thecurrent.app › reformed" instead of
// filling the screen. Kept free of React so the rules are tested on their own
// (scripts/tests/linkify-logic.ts). The on-screen part is src/components/ui/linkified-text.tsx.
//
// Nothing here changes the stored message: it only decides how text is shown.

export type LinkifiedSegment =
  | { kind: "text"; text: string }
  | {
      kind: "link"
      /** Exactly what was written in the message. */
      text: string
      /** Safe address to open: always http or https. */
      href: string
      /** Short words shown instead of the address. */
      label: string
    }

// http(s):// addresses, or bare www. addresses. Stops at whitespace and at characters that
// never belong to an address written in a message (<, >, quotes, backticks).
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"'` ‘’“”]+/gi
// [label](https://address) as written by some templates.
const MARKDOWN_LINK_PATTERN = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/gi

const TRAILING_PUNCTUATION = /[.,;:!?*_~]+$/
const MAX_LABEL_LENGTH = 40
const MAX_PATH_PART_LENGTH = 24

/** Only http and https addresses are ever linked. Returns null for anything else. */
export function toSafeHref(raw: string): string | null {
  const candidate = /^www\./i.test(raw) ? `https://${raw}` : raw
  if (!/^https?:\/\//i.test(candidate)) return null
  try {
    const url = new URL(candidate)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    if (!url.hostname || !url.hostname.includes(".")) return null
    // Addresses with a user name or password in them are a common phishing trick.
    if (url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}

/** Drops punctuation that ends a sentence and a closing bracket that has no opening one. */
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
  // A readable word has at least three letters in a row ("book", not "CL0" or "1").
  if (!/[a-z]{3,}/i.test(part)) return true
  if (/[^\p{L}\p{N}._ -]/u.test(part)) return true
  if (/^[0-9a-f-]{16,}$/i.test(part)) return true
  // Mixed letters and digits with no separator, e.g. cuid() ids or tokens.
  if (part.length >= 12 && /\d/.test(part) && /[a-z]/i.test(part) && !/[-_.]/.test(part)) return true
  return false
}

/**
 * "balancestudios.ie › book" for https://www.balancestudios.ie/book?utm_source=x. The host
 * without "www.", then the first part of the path when it reads as a word. Query strings and ids are left out.
 */
export function describeLink(href: string): string {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return shorten(href, MAX_LABEL_LENGTH)
  }
  const host = url.hostname.replace(/^www\./i, "").toLowerCase()
  const parts = url.pathname
    .split("/")
    .map((part) => safeDecode(part).trim())
    .filter(Boolean)
  const ownLabel = describeOwnLink(host, parts)
  if (ownLabel) return ownLabel
  // Only the first part is used: later parts are usually ids, tokens or tracking codes.
  const readable = parts[0] && !looksLikeCode(parts[0]) ? parts[0] : null
  const label = readable ? `${host} › ${readable.replace(/\.(html?|php|aspx?)$/i, "")}` : host
  return shorten(label, MAX_LABEL_LENGTH)
}

// Links to CURRENT's own pages (booking site, account, payment links) get plain names, since
// the address itself says little to a studio or a customer. Any other site keeps its name, so
// nobody can disguise where a link really goes.
const OWN_HOST = /(^|\.)thecurrent\.app$/
const OWN_LINK_NAMES: Array<[RegExp, string]> = [
  [/^(reset-password|reset)$/i, "Password reset link"],
  [/^(setup|set-up|activate|welcome)$/i, "Account set-up link"],
  [/^(checkout|pay|payment|payment-link|membership-link)$/i, "Payment link"],
  [/^(book|booking|class|classes|schedule|timetable|events?)$/i, "Booking link"],
  [/^(vault|videos?|courses?)$/i, "Video link"],
  [/^(gift|gifts|voucher|offer|offers|refer|referral)$/i, "Offer link"],
  [/^q$/i, "QR code link"],
  [/^(account|profile|portal)$/i, "Your account"],
]

function describeOwnLink(host: string, parts: string[]) {
  if (!OWN_HOST.test(host)) return null
  for (const [pattern, name] of OWN_LINK_NAMES) {
    if (parts.some((part) => pattern.test(part))) return name
  }
  return null
}

function shorten(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function linkSegment(text: string, rawAddress: string, label?: string): LinkifiedSegment | null {
  const href = toSafeHref(rawAddress)
  if (!href) return null
  const cleanLabel = label?.trim()
  return { kind: "link", text, href, label: cleanLabel ? shorten(cleanLabel, 80) : describeLink(href) }
}

function pushText(segments: LinkifiedSegment[], text: string) {
  if (!text) return
  const last = segments.at(-1)
  if (last?.kind === "text") last.text += text
  else segments.push({ kind: "text", text })
}

function splitBareAddresses(text: string, segments: LinkifiedSegment[]) {
  let cursor = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0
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
export function linkifyText(text: string | null | undefined): LinkifiedSegment[] {
  if (!text) return []
  const segments: LinkifiedSegment[] = []
  let cursor = 0
  for (const match of text.matchAll(MARKDOWN_LINK_PATTERN)) {
    const start = match.index ?? 0
    const segment = linkSegment(match[0], match[2], match[1])
    if (!segment) continue
    splitBareAddresses(text.slice(cursor, start), segments)
    segments.push(segment)
    cursor = start + match[0].length
  }
  splitBareAddresses(text.slice(cursor), segments)
  return segments
}

/** The same text with every address replaced by its short label, for one-line previews. */
export function shortenLinksInText(text: string | null | undefined): string {
  return linkifyText(text)
    .map((segment) => (segment.kind === "link" ? segment.label : segment.text))
    .join("")
}

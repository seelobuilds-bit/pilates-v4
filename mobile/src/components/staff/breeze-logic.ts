// Breeze in the owner's phone app: the plain logic (no React, no phone parts), so it can be tested
// with `pnpm test`. The screens are in breeze-*.tsx. The server half is /api/mobile/breeze.

// ---------- What the server sends ----------

export type BreezeFile = { title: string; subtitle: string; url: string }

export type BreezeOutcome = { label: string; ok: boolean; status: number; message: string | null }

/** A change Breeze prepared (any dashboard action). Nothing happens until the owner taps Approve. */
export type BreezeChangeCard = {
  id: string
  kind: "studio_action"
  title: string
  summary: string
  risk: "normal" | "sends" | "money" | "destructive" | "connection"
  page: string | null
  steps: { label: string; name: string; risk: string; details: string[] }[]
  state?: "done" | "partly" | "failed" | "dismissed"
  outcomes?: BreezeOutcome[]
}

/** A client group + draft email Breeze prepared. Approving makes a draft; nothing is sent. */
export type BreezeCampaignCard = {
  id: string
  kind: "campaign_draft"
  groupName: string
  rules: string[]
  match: "all" | "any"
  matching: number
  canEmail: number
  campaignName: string
  subject: string
  body: string
  state?: "approved" | "dismissed"
  url?: string
}

export type BreezeCard = BreezeChangeCard | BreezeCampaignCard

export type BreezeTurnStatus = "RUNNING" | "DONE" | "FAILED" | "LIMIT" | "DECLINED"

export type BreezeTurn = {
  id: string
  question: string
  answer: string
  status: BreezeTurnStatus | string
  files?: BreezeFile[]
  actions?: BreezeCard[]
}

export type BreezeChatSummary = { id: string; title: string; updatedAt: string; questions: number; running: boolean }

/** One line of the answer stream. */
export type BreezeStreamEvent =
  | { t: "run"; id?: string }
  | { t: "status"; text?: string }
  | { t: "delta"; text?: string }
  | { t: "file"; file?: BreezeFile }
  | { t: "action"; action?: BreezeCard }
  | { t: "done"; status?: string }
  | { t: "error"; text?: string }

// ---------- On screen ----------

export type BreezeMessage = {
  id: string
  role: "owner" | "breeze"
  text: string
  files: BreezeFile[]
  cards: BreezeCard[]
  failed?: boolean
  /** Still being answered at the other end (streaming here, or running while we were away). */
  pending?: boolean
  /** The server's id for this answer (the turn id, or the streamed "run" line), used to report it. */
  runId?: string
}

export type BreezeChat = {
  messages: BreezeMessage[]
  /** An answer is coming in on this screen right now. */
  streaming: boolean
  /** What Breeze says it is doing ("Looking at your bookings…"). */
  status: string
  loaded: boolean
}

export const EMPTY_BREEZE_CHAT: BreezeChat = { messages: [], streaming: false, status: "", loaded: false }

export const BREEZE_SUGGESTIONS = [
  "How did this week go?",
  "Who hasn't been in for 3 weeks?",
  "Which classes are filling up?",
  "Make me a report on last month",
]

/** The two shown on the Today card. */
export const BREEZE_TODAY_SUGGESTIONS = [BREEZE_SUGGESTIONS[0], BREEZE_SUGGESTIONS[2]]

export const BREEZE_TEAM_LINK = "/studio/talk-to-current"

export const BREEZE_SLOW_NOTE = "Breeze is working on it — you can leave, I'll let you know when it's done."

const FAILED_TEXT = "That one didn't finish, sorry. Ask me again?"

export function isBreezeReportUrl(url: unknown): url is string {
  return typeof url === "string" && /^\/api\/mobile\/breeze\/reports\/[a-z0-9-]+(\?days=\d{1,3})?$/.test(url)
}

export function isConversationId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value)
}

/** A fresh conversation id (UUID shape). `random` returns 0-1, like Math.random. */
export function newConversationId(random: () => number = Math.random) {
  const hex = (count: number) => Array.from({ length: count }, () => Math.floor(random() * 16).toString(16)).join("")
  const variant = (8 + Math.floor(random() * 4)).toString(16)
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`
}

export function messagesFromTurns(turns: BreezeTurn[]): BreezeMessage[] {
  return turns.flatMap((turn) => [
    { id: `${turn.id}-q`, role: "owner" as const, text: turn.question, files: [], cards: [] },
    {
      id: `${turn.id}-a`,
      role: "breeze" as const,
      text: turn.answer || (turn.status === "FAILED" ? FAILED_TEXT : ""),
      files: (turn.files ?? []).filter((file) => isBreezeReportUrl(file?.url)),
      cards: (turn.actions ?? []).filter(isKnownCard),
      failed: turn.status === "FAILED",
      pending: turn.status === "RUNNING",
      runId: turn.id,
    },
  ])
}

function isKnownCard(card: unknown): card is BreezeCard {
  const kind = (card as { kind?: unknown } | null)?.kind
  return kind === "studio_action" || kind === "campaign_draft"
}

export function chatIsRunning(chat: BreezeChat) {
  return chat.messages.some((message) => message.pending)
}

/**
 * One stream line applied to the answer being written. Returns the new answer, the new status
 * text, and whether the job has ended (done or error).
 */
export function applyStreamEvent(message: BreezeMessage, status: string, event: BreezeStreamEvent): { message: BreezeMessage; status: string; ended: boolean } {
  switch (event.t) {
    case "run":
      return typeof event.id === "string" && event.id ? { message: { ...message, runId: event.id }, status, ended: false } : { message, status, ended: false }
    case "status":
      return { message, status: event.text || status, ended: false }
    case "delta":
      return event.text ? { message: { ...message, text: message.text + event.text }, status: "", ended: false } : { message, status, ended: false }
    case "file":
      return event.file && isBreezeReportUrl(event.file.url)
        ? { message: { ...message, files: [...message.files, event.file] }, status, ended: false }
        : { message, status, ended: false }
    case "action": {
      const card = event.action
      if (!isKnownCard(card)) return { message, status, ended: false }
      // A newer version replaces the campaign card before it in this answer.
      const cards = card.kind === "campaign_draft" ? message.cards.filter((existing) => existing.kind !== "campaign_draft") : message.cards
      return { message: { ...message, cards: [...cards, card] }, status, ended: false }
    }
    case "done":
      return { message: { ...message, pending: false }, status: "", ended: true }
    case "error": {
      const text = event.text || "Something went wrong. Please try again."
      return { message: { ...message, text: message.text ? `${message.text}\n\n${text}` : text, failed: true, pending: false }, status: "", ended: true }
    }
    default:
      return { message, status, ended: false }
  }
}

export function parseStreamLine(line: string): BreezeStreamEvent | null {
  if (!line.trim()) return null
  try {
    const event = JSON.parse(line) as { t?: unknown }
    return event && typeof event === "object" && typeof event.t === "string" ? (event as BreezeStreamEvent) : null
  } catch {
    return null
  }
}

/** Cuts a stream of text into whole lines; keeps the unfinished last piece for the next chunk. */
export function createLineSplitter() {
  let buffer = ""
  return {
    push(chunk: string): string[] {
      buffer += chunk
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      return lines.filter((line) => line.trim().length > 0)
    },
    /** Whatever is left once the stream ends. */
    end(): string[] {
      const rest = buffer
      buffer = ""
      return rest.trim() ? [rest] : []
    },
  }
}

/**
 * Turns UTF-8 bytes into text a chunk at a time. A letter split across two chunks (é, €, an emoji)
 * waits for its other half instead of turning into a broken character.
 */
export function createUtf8Decoder() {
  let pending: number[] = []
  return (bytes: Uint8Array): string => {
    const all = pending.length ? [...pending, ...Array.from(bytes)] : Array.from(bytes)
    pending = []
    let out = ""
    let index = 0
    while (index < all.length) {
      const first = all[index]
      const size = first < 0x80 ? 1 : first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1
      if (index + size > all.length) {
        pending = all.slice(index)
        break
      }
      let code = size === 1 ? first : first & (size === 2 ? 0x1f : size === 3 ? 0x0f : 0x07)
      for (let next = 1; next < size; next += 1) code = (code << 6) | (all[index + next] & 0x3f)
      out += size === 1 && first >= 0x80 ? "�" : String.fromCodePoint(code)
      index += size
    }
    return out
  }
}

// ---------- Answer text (the same small markdown as the web panel) ----------

export type BreezeInline =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; href: string; text: string }

export type BreezeBlock =
  | { type: "paragraph"; inlines: BreezeInline[] }
  | { type: "heading"; inlines: BreezeInline[] }
  | { type: "list"; ordered: boolean; items: BreezeInline[][] }
  | { type: "table"; head: BreezeInline[][]; rows: BreezeInline[][][] }

/** Only links to pages inside the studio dashboard become tappable (same rule as the web). */
export function isSafeBreezeLink(href: string) {
  return /^\/studio(\/[A-Za-z0-9\-_/]*)?(\?[A-Za-z0-9\-_=&%.]*)?(#[A-Za-z0-9\-_]*)?$/.test(href) && !href.includes("//")
}

const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`/g

export function parseBreezeInline(source: string): BreezeInline[] {
  const out: BreezeInline[] = []
  let last = 0
  for (const match of source.matchAll(INLINE)) {
    const index = match.index ?? 0
    if (index > last) out.push({ type: "text", text: source.slice(last, index) })
    if (match[1] !== undefined) out.push({ type: "bold", text: match[1] })
    else if (match[2] !== undefined) {
      const href = match[3]
      out.push(isSafeBreezeLink(href) ? { type: "link", href, text: match[2] } : { type: "text", text: match[2] })
    } else if (match[4] !== undefined) out.push({ type: "code", text: match[4] })
    last = index + match[0].length
  }
  if (last < source.length) out.push({ type: "text", text: source.slice(last) })
  return out
}

function tableCells(line: string) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim())
}

const isTableLine = (line: string) => /^\s*\|.*\|\s*$/.test(line)
const isDividerLine = (line: string) => /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes("-")
const bullet = (line: string) => line.match(/^\s*[-*•]\s+(.*)$/)
const numbered = (line: string) => line.match(/^\s*\d+[.)]\s+(.*)$/)

export function parseBreezeMarkdown(source: string): BreezeBlock[] {
  const lines = source.replace(/\r/g, "").split("\n")
  const blocks: BreezeBlock[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", inlines: parseBreezeInline(paragraph.join(" ")) })
    paragraph = []
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.trim()) {
      flush()
      continue
    }
    if (isTableLine(line) && i + 1 < lines.length && isDividerLine(lines[i + 1])) {
      flush()
      const head = tableCells(line).map(parseBreezeInline)
      const rows: BreezeInline[][][] = []
      i += 2
      while (i < lines.length && isTableLine(lines[i])) {
        rows.push(tableCells(lines[i]).map(parseBreezeInline))
        i += 1
      }
      i -= 1
      blocks.push({ type: "table", head, rows })
      continue
    }
    const heading = line.match(/^\s*#{1,4}\s+(.*)$/)
    if (heading) {
      flush()
      blocks.push({ type: "heading", inlines: parseBreezeInline(heading[1]) })
      continue
    }
    const item = bullet(line) || numbered(line)
    if (item) {
      flush()
      const ordered = !bullet(line)
      const items: BreezeInline[][] = []
      while (i < lines.length) {
        const next = ordered ? numbered(lines[i]) : bullet(lines[i])
        if (!next) break
        items.push(parseBreezeInline(next[1]))
        i += 1
      }
      i -= 1
      blocks.push({ type: "list", ordered, items })
      continue
    }
    paragraph.push(line.trim())
  }
  flush()
  return blocks
}

/** Where a tapped link goes: the team pill, or a dashboard page on the website. */
export function breezeLinkTarget(href: string, baseUrl: string): { kind: "team" | "page"; url: string } | null {
  if (!isSafeBreezeLink(href)) return null
  const base = baseUrl.replace(/\/$/, "")
  return { kind: href.split(/[?#]/)[0] === BREEZE_TEAM_LINK ? "team" : "page", url: `${base}${href}` }
}

// ---------- Approve cards ----------

export const BREEZE_RISK_NOTE: Record<BreezeChangeCard["risk"], string | null> = {
  normal: null,
  sends: "This sends to clients.",
  destructive: "This can't be undone.",
  connection: "This changes a connected service.",
  money: "This moves money.",
}

export function changeCardBadge(card: BreezeChangeCard) {
  return card.state === "done" ? "Done" : card.state === "partly" ? "Partly done" : card.state === "failed" ? "Didn't work" : card.state === "dismissed" ? "Put aside" : "For your OK"
}

export function campaignCardBadge(card: BreezeCampaignCard) {
  return card.state === "approved" ? "Draft ready" : card.state === "dismissed" ? "Put aside" : "For your OK"
}

/** Approve is only open while the card is undecided, and a money card needs its tick first. */
export function canApproveChange(card: BreezeChangeCard, moneyConfirmed: boolean) {
  if (card.state) return false
  return card.risk !== "money" || moneyConfirmed
}

export function approveLabel(card: BreezeChangeCard) {
  return card.steps.length > 1 ? `Approve all ${card.steps.length}` : "Approve"
}

/** The card after the server answered an Approve or Not now. */
export function decidedChangeCard(card: BreezeChangeCard, decision: "approve" | "dismiss", reply: { state?: unknown; outcomes?: unknown }): BreezeChangeCard {
  if (decision === "dismiss") return { ...card, state: "dismissed" }
  const state = reply.state === "done" || reply.state === "partly" || reply.state === "failed" ? reply.state : "done"
  return { ...card, state, outcomes: Array.isArray(reply.outcomes) ? (reply.outcomes as BreezeOutcome[]) : [] }
}

export function decidedCampaignCard(card: BreezeCampaignCard, decision: "approve" | "dismiss", reply: { url?: unknown }): BreezeCampaignCard {
  if (decision === "dismiss") return { ...card, state: "dismissed" }
  return { ...card, state: "approved", url: typeof reply.url === "string" ? reply.url : card.url }
}

export function matchLine(card: BreezeCampaignCard) {
  const clients = `${card.matching.toLocaleString("en-GB")} ${card.matching === 1 ? "client matches" : "clients match"}`
  return `${clients}, ${card.canEmail.toLocaleString("en-GB")} can get emails`
}

export function shortPreview(body: string, limit = 220) {
  const flat = body.replace(/\s+/g, " ").trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1).trimEnd()}…` : flat
}

/** Swap one card for its decided version, in whichever message holds it. */
export function replaceCard(messages: BreezeMessage[], next: BreezeCard): BreezeMessage[] {
  return messages.map((message) => (message.cards.some((card) => card.id === next.id)
    ? { ...message, cards: message.cards.map((card) => (card.id === next.id ? next : card)) }
    : message))
}

// ---------- Small words ----------

export function breezeTimeAgo(iso: string, now = Date.now()) {
  const time = new Date(iso).getTime()
  if (!Number.isFinite(time)) return ""
  const minutes = Math.max(0, Math.round((now - time) / 60000))
  if (minutes < 1) return "Just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`
  const days = Math.round(minutes / (60 * 24))
  return days === 1 ? "Yesterday" : `${days} days ago`
}

export function breezeGreeting(firstName: string | null | undefined) {
  const name = String(firstName || "").trim()
  return `Hi${name ? ` ${name}` : ""}, ask me anything about your studio`
}

/** A safe file name for a report saved on the phone. */
export function reportFileName(file: BreezeFile) {
  const base = file.title.replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "Breeze-report"
  return `${base}.pdf`
}

// ---------- The orb's colours ----------

type Rgb = [number, number, number]

function parseHex(value: string): Rgb | null {
  const text = String(value || "").trim().toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text)
  if (short) return [parseInt(short[1] + short[1], 16), parseInt(short[2] + short[2], 16), parseInt(short[3] + short[3], 16)]
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/.exec(text)
  if (long) return [parseInt(long[1], 16), parseInt(long[2], 16), parseInt(long[3], 16)]
  return null
}

function hex(color: Rgb) {
  return "#" + color.map((part) => Math.round(Math.max(0, Math.min(255, part))).toString(16).padStart(2, "0")).join("")
}

function mixRgb(top: Rgb, bottom: Rgb, amount: number): Rgb {
  return [0, 1, 2].map((index) => top[index] * amount + bottom[index] * (1 - amount)) as Rgb
}

/** Light, middle and dark shades of the studio's colour for the orb (like the web's 300/600/800). */
export function orbShades(brand: string) {
  const base = parseHex(brand) || [124, 58, 237]
  return {
    light: hex(mixRgb([255, 255, 255], base, 0.45)),
    mid: hex(base),
    dark: hex(mixRgb([0, 0, 0], base, 0.38)),
  }
}

/** The orb without its eyes (the eyes are drawn on top so they can blink). Same drawing as the web. */
export function orbSvg(shades: { light: string; mid: string; dark: string }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">`
    + `<defs><radialGradient id="g" cx="0.34" cy="0.28" r="0.85">`
    + `<stop offset="0" stop-color="${shades.light}"/><stop offset="0.6" stop-color="${shades.mid}"/><stop offset="1" stop-color="${shades.dark}"/>`
    + `</radialGradient></defs>`
    + `<path d="M10 62c-7 9 4 14 22 10" fill="none" stroke="${shades.light}" stroke-width="5" stroke-linecap="round"/>`
    + `<circle cx="48" cy="46" r="34" fill="url(#g)"/>`
    + `<ellipse cx="36" cy="27" rx="13" ry="7" transform="rotate(-28 36 27)" fill="#ffffff" fill-opacity="0.28"/>`
    + `<path d="M32 72c20 4 46-7 55-22 4-7 0-11-7-9" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-opacity="0.95"/>`
    + `</svg>`
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Base64 of plain ASCII text (the orb drawing), without relying on the phone having btoa. */
export function asciiToBase64(text: string) {
  let out = ""
  for (let index = 0; index < text.length; index += 3) {
    const a = text.charCodeAt(index) & 0xff
    const b = index + 1 < text.length ? text.charCodeAt(index + 1) & 0xff : NaN
    const c = index + 2 < text.length ? text.charCodeAt(index + 2) & 0xff : NaN
    const triple = (a << 16) | ((b || 0) << 8) | (c || 0)
    out += BASE64[(triple >> 18) & 63] + BASE64[(triple >> 12) & 63]
    out += Number.isNaN(b) ? "=" : BASE64[(triple >> 6) & 63]
    out += Number.isNaN(c) ? "=" : BASE64[triple & 63]
  }
  return out
}

export function orbDataUri(brand: string) {
  return `data:image/svg+xml;base64,${asciiToBase64(orbSvg(orbShades(brand)))}`
}

// ---------- Asking first, and reporting an answer (store rules) ----------

export const BREEZE_CONSENT_TITLE = "Before we start"

export const BREEZE_CONSENT_TEXT = "Breeze uses AI from Anthropic, an AI company, to answer you. When you ask something, your question and the studio information needed to answer it (for example classes, bookings, client names and payments) are sent securely to Anthropic to work out the answer. Breeze can only get changes ready; nothing changes and no money moves until you tap Approve."

export const BREEZE_PRIVACY_URL = "https://www.thecurrent.app/privacy-policy"

/** Where the owner's "Allow" is remembered on this phone: one per studio and owner. */
export function breezeConsentKey(studioSubdomain: string | null | undefined, userId: string | null | undefined) {
  const clean = (value: string | null | undefined) => String(value || "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60) || "none"
  return `breeze_ai_ok_${clean(studioSubdomain)}_${clean(userId)}`
}

export type BreezeReportReason = "wrong" | "offensive" | "unsafe" | "other"

export const BREEZE_REPORT_REASONS: { value: BreezeReportReason; label: string }[] = [
  { value: "wrong", label: "It's wrong" },
  { value: "offensive", label: "It's offensive" },
  { value: "unsafe", label: "It's harmful or unsafe" },
  { value: "other", label: "Something else" },
]

/** A finished answer from the server can be reported (not one still coming in, or our own error text). */
export function canReportAnswer(message: BreezeMessage) {
  return message.role === "breeze" && !message.pending && !!message.runId && message.text.trim().length > 0
}

export function reportBody(runId: string, reason: BreezeReportReason, note: string) {
  const trimmed = note.trim().slice(0, 1000)
  return trimmed ? { runId, reason, note: trimmed } : { runId, reason }
}

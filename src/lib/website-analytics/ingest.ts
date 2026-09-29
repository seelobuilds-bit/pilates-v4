// Turns one message from the tracking script into a clean, validated event. Accepts the short
// keys the current script sends and the long keys older copies of the script sent.

import { hostOf, isSameSite, registrableHost } from "./sources"

export const WEBSITE_TRACK_MAX_BODY_BYTES = 8 * 1024

export const WEBSITE_EVENT_TYPES = [
  "PAGE_VIEW",
  "CLICK",
  "FORM_SUBMIT",
  "SCROLL_DEPTH",
  "OUTBOUND_LINK",
  "CONVERSION",
  "CUSTOM",
] as const

export type WebsiteTrackEventType = (typeof WEBSITE_EVENT_TYPES)[number]

export type WebsiteTrackEvent = {
  trackingId: string
  visitorKey: string
  sessionId: string | null
  isNewSession: boolean
  type: WebsiteTrackEventType
  rawPageUrl: string
  pageUrl: string
  pagePath: string
  pageHost: string
  pageTitle: string | null
  referrer: string | null
  utmSource: string | null
  utmMedium: string | null
  utmCampaign: string | null
  utmTerm: string | null
  utmContent: string | null
  eventName: string | null
  eventData: string | null
  elementId: string | null
  elementClass: string | null
  elementText: string | null
  scrollDepth: number | null
  maxTouchPoints: number
}

const ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/

function pick(body: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    if (body[key] !== undefined && body[key] !== null) return body[key]
  }
  return undefined
}

// Control characters (NUL above all) are dropped: Postgres refuses them in text and jsonb.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g

function text(value: unknown, max: number) {
  if (typeof value !== "string") return null
  const trimmed = value.replace(CONTROL_CHARACTERS, " ").replace(/\s+/g, " ").trim()
  return trimmed ? trimmed.slice(0, max) : null
}

function eventDataText(value: unknown) {
  if (value === undefined || value === null || value === "") return null
  try {
    const json = typeof value === "string" ? JSON.stringify({ value }) : JSON.stringify(value)
    if (!json || json.length > 2000 || /\\u0000/.test(json)) return null
    return json
  } catch {
    return null
  }
}

function hashRoute(url: URL) {
  return /^#!?\//.test(url.hash) ? url.hash.slice(0, 200) : ""
}

/** Page address without its query (tokens, e-mail addresses) apart from the route hash. */
export function cleanPageUrl(url: URL) {
  return `${url.origin}${url.pathname}${hashRoute(url)}`.slice(0, 1000)
}

export function cleanReferrer(referrer: unknown) {
  if (typeof referrer !== "string" || !referrer.trim()) return null
  try {
    const url = new URL(referrer)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    return `${url.origin}${url.pathname}`.slice(0, 500)
  } catch {
    return null
  }
}

export function parseWebsiteTrackPayload(raw: unknown): WebsiteTrackEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>

  const trackingId = text(pick(body, "t", "trackingId"), 64)
  const visitorKey = text(pick(body, "v", "visitorId"), 64)
  const type = text(pick(body, "type"), 32)
  if (!trackingId || !ID_PATTERN.test(trackingId)) return null
  if (!visitorKey || !ID_PATTERN.test(visitorKey)) return null
  if (!type || !(WEBSITE_EVENT_TYPES as readonly string[]).includes(type)) return null

  const rawPageUrl = text(pick(body, "u", "pageUrl"), 2000)
  if (!rawPageUrl) return null
  let url: URL
  try {
    url = new URL(rawPageUrl)
  } catch {
    return null
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null

  const sessionRaw = text(pick(body, "s", "sessionId"), 64)
  const params = url.searchParams
  const scrollRaw = Number(pick(body, "sd", "scrollDepth"))
  const touchRaw = Number(pick(body, "tp"))

  return {
    trackingId,
    visitorKey,
    sessionId: sessionRaw && ID_PATTERN.test(sessionRaw) ? sessionRaw : null,
    isNewSession: pick(body, "ns") === 1 || pick(body, "ns") === true,
    type: type as WebsiteTrackEventType,
    rawPageUrl: url.toString(),
    pageUrl: cleanPageUrl(url),
    pagePath: `${url.pathname}${hashRoute(url)}`.slice(0, 500) || "/",
    pageHost: url.hostname.toLowerCase(),
    pageTitle: text(pick(body, "ti", "pageTitle"), 300),
    referrer: cleanReferrer(pick(body, "r", "referrer")),
    utmSource: text(params.get("utm_source"), 100),
    utmMedium: text(params.get("utm_medium"), 100),
    utmCampaign: text(params.get("utm_campaign"), 150),
    utmTerm: text(params.get("utm_term"), 150),
    utmContent: text(params.get("utm_content"), 150),
    eventName: text(pick(body, "en", "eventName"), 100),
    eventData: eventDataText(pick(body, "ed", "eventData")),
    elementId: text(pick(body, "ei", "elementId"), 100),
    elementClass: text(pick(body, "ec", "elementClass"), 200),
    elementText: text(pick(body, "et", "elementText"), 100),
    scrollDepth: Number.isFinite(scrollRaw) ? Math.max(0, Math.min(100, Math.round(scrollRaw))) : null,
    maxTouchPoints: Number.isFinite(touchRaw) ? Math.max(0, Math.min(20, Math.round(touchRaw))) : 0,
  }
}

const LOCAL_HOST_PATTERN = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])$|\.(local|localhost|test|internal)$/

// Hosting and site-builder addresses where test copies and previews of a site live.
const PREVIEW_HOST_PATTERN =
  /\.(vercel\.app|netlify\.app|pages\.dev|github\.io|webflow\.io|framer\.app|framer\.website|wixsite\.com|wixstudio\.io|editorx\.io|squarespace\.com|myshopify\.com|web\.app|firebaseapp\.com|onrender\.com|herokuapp\.com|ngrok-free\.app|ngrok\.app|ngrok\.io|trycloudflare\.com|stackblitz\.io|csb\.app)$/

/**
 * Counts the studio's site on any real address (so a move to a new domain keeps counting), but not
 * local copies, and not preview copies on hosting addresses (for example its *.vercel.app address)
 * unless that address is the website the studio set.
 */
export function isAllowedWebsiteHost(pageHost: string, configuredWebsiteUrl: string | null | undefined, allowLocal = false) {
  if (!pageHost) return false
  if (LOCAL_HOST_PATTERN.test(pageHost)) return allowLocal
  const configuredHost = hostOf(normalizeWebsiteUrl(configuredWebsiteUrl))
  if (configuredHost && isSameSite(pageHost, configuredHost)) return true
  return !PREVIEW_HOST_PATTERN.test(pageHost)
}

export function normalizeWebsiteUrl(value: string | null | undefined) {
  const trimmed = (value || "").trim()
  if (!trimmed) return null
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (!url.hostname.includes(".")) return null
    return `${url.protocol}//${url.hostname.toLowerCase()}`
  } catch {
    return null
  }
}

export function websiteDisplayHost(value: string | null | undefined) {
  return registrableHost(hostOf(normalizeWebsiteUrl(value)))
}

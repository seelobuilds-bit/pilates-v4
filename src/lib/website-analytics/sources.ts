// Where a visit came from, worked out once when the visit starts (its first page view).
// Order: UTM tags the studio added themselves, then ad click ids, then the page the visitor came
// from, then the app whose built-in browser opened the site (Instagram's browser often sends no
// referrer at all), and finally Direct.

import type { ParsedUserAgent } from "./user-agent"

export type WebsiteSourceMedium = "search" | "social" | "email" | "paid" | "referral" | "direct"

export type WebsiteSource = {
  source: string
  medium: WebsiteSourceMedium
}

const DIRECT: WebsiteSource = { source: "Direct", medium: "direct" }

type HostRule = { pattern: RegExp; source: string; medium: WebsiteSourceMedium }

const HOST_RULES: HostRule[] = [
  { pattern: /(^|\.)instagram\.com$/, source: "Instagram", medium: "social" },
  { pattern: /(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, source: "Facebook", medium: "social" },
  { pattern: /(^|\.)(tiktok\.com)$/, source: "TikTok", medium: "social" },
  { pattern: /(^|\.)(t\.co|twitter\.com|x\.com)$/, source: "X", medium: "social" },
  { pattern: /(^|\.)(linkedin\.com|lnkd\.in)$/, source: "LinkedIn", medium: "social" },
  { pattern: /(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, source: "Pinterest", medium: "social" },
  { pattern: /(^|\.)(youtube\.com|youtu\.be)$/, source: "YouTube", medium: "social" },
  { pattern: /(^|\.)(reddit\.com)$/, source: "Reddit", medium: "social" },
  { pattern: /(^|\.)(threads\.net|threads\.com)$/, source: "Threads", medium: "social" },
  { pattern: /(^|\.)(snapchat\.com)$/, source: "Snapchat", medium: "social" },
  { pattern: /(^|\.)(whatsapp\.com|wa\.me)$/, source: "WhatsApp", medium: "social" },
  { pattern: /(^|\.)(linktr\.ee|linkin\.bio|beacons\.ai|lnk\.bio)$/, source: "Link in bio", medium: "social" },
  { pattern: /^(mail\.google\.com|outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com|mail\.yahoo\.com|mail\.aol\.com)$/, source: "Email", medium: "email" },
  { pattern: /(^|\.)google\.[a-z.]+$/, source: "Google", medium: "search" },
  { pattern: /(^|\.)bing\.com$/, source: "Bing", medium: "search" },
  { pattern: /(^|\.)duckduckgo\.com$/, source: "DuckDuckGo", medium: "search" },
  { pattern: /(^|\.)(search\.)?yahoo\.[a-z.]+$/, source: "Yahoo", medium: "search" },
  { pattern: /(^|\.)ecosia\.org$/, source: "Ecosia", medium: "search" },
  { pattern: /(^|\.)(search\.brave\.com)$/, source: "Brave Search", medium: "search" },
  { pattern: /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/, source: "AI assistant", medium: "referral" },
  { pattern: /(^|\.)(classpass\.com)$/, source: "ClassPass", medium: "referral" },
  { pattern: /(^|\.)thecurrent\.app$/, source: "CURRENT booking page", medium: "referral" },
]

// Common spellings studios use in UTM tags.
const UTM_SOURCE_NAMES: Record<string, string> = {
  ig: "Instagram",
  insta: "Instagram",
  instagram: "Instagram",
  fb: "Facebook",
  facebook: "Facebook",
  meta: "Facebook",
  tiktok: "TikTok",
  tt: "TikTok",
  google: "Google",
  bing: "Bing",
  email: "Email",
  newsletter: "Email",
  mailchimp: "Email",
  klaviyo: "Email",
  current: "Email",
  sms: "Text message",
  text: "Text message",
  whatsapp: "WhatsApp",
  linktree: "Link in bio",
  linkinbio: "Link in bio",
  qr: "QR code",
  qrcode: "QR code",
  flyer: "Flyer",
  poster: "Flyer",
  classpass: "ClassPass",
}

const SOCIAL_SOURCES = new Set([
  "Instagram",
  "Facebook",
  "TikTok",
  "X",
  "LinkedIn",
  "Pinterest",
  "YouTube",
  "Reddit",
  "Threads",
  "Snapchat",
  "WhatsApp",
  "Link in bio",
])

export function registrableHost(host: string | null | undefined) {
  return (host || "").trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "")
}

export function hostOf(url: string | null | undefined) {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** True when both hosts are the same site (www. or not, or one is a sub-domain of the other). */
export function isSameSite(hostA: string | null | undefined, hostB: string | null | undefined) {
  const a = registrableHost(hostA)
  const b = registrableHost(hostB)
  if (!a || !b) return false
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)
}

function titleCase(value: string) {
  return value
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

function normalizeUtmSource(raw: string) {
  const key = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "")
  if (UTM_SOURCE_NAMES[key]) return UTM_SOURCE_NAMES[key]
  const fromHost = HOST_RULES.find((rule) => rule.pattern.test(raw.trim().toLowerCase()))
  if (fromHost) return fromHost.source
  return titleCase(raw.trim()).slice(0, 60)
}

function mediumForUtm(source: string, utmMedium: string | null): WebsiteSourceMedium {
  const medium = (utmMedium || "").trim().toLowerCase()
  if (/^(cpc|ppc|paid|paidsocial|paid_social|paid-social|ads?|display|cpm|retargeting)$/.test(medium)) return "paid"
  if (/^(e-?mail|newsletter)$/.test(medium) || source === "Email") return "email"
  if (/^(social|social-media|organic_social|organic-social|bio|story|stories|post|reel|dm)$/.test(medium)) return "social"
  if (/^(organic|search|seo)$/.test(medium)) return "search"
  if (SOCIAL_SOURCES.has(source)) return "social"
  if (["Google", "Bing"].includes(source)) return "search"
  return "referral"
}

export function classifyWebsiteSource(input: {
  pageUrl: string | null | undefined
  referrer: string | null | undefined
  utmSource?: string | null
  utmMedium?: string | null
  userAgent?: Pick<ParsedUserAgent, "inAppBrowser"> | null
}): WebsiteSource {
  const pageHost = hostOf(input.pageUrl)

  if (input.utmSource && input.utmSource.trim()) {
    const source = normalizeUtmSource(input.utmSource)
    return { source, medium: mediumForUtm(source, input.utmMedium ?? null) }
  }

  let params: URLSearchParams | null = null
  try {
    params = input.pageUrl ? new URL(input.pageUrl).searchParams : null
  } catch {
    params = null
  }
  if (params?.get("gclid") || params?.get("gbraid") || params?.get("wbraid")) {
    return { source: "Google", medium: "paid" }
  }
  if (params?.get("msclkid")) return { source: "Bing", medium: "paid" }
  if (params?.get("ttclid")) return { source: "TikTok", medium: "paid" }

  const referrerHost = hostOf(input.referrer)
  if (referrerHost && !isSameSite(referrerHost, pageHost)) {
    const rule = HOST_RULES.find((candidate) => candidate.pattern.test(referrerHost))
    // Instagram and Facebook both add fbclid; the referrer tells them apart.
    if (rule) return { source: rule.source, medium: rule.medium }
    return { source: registrableHost(referrerHost).slice(0, 60), medium: "referral" }
  }

  if (input.userAgent?.inAppBrowser) {
    return { source: input.userAgent.inAppBrowser, medium: "social" }
  }
  if (params?.get("fbclid")) return { source: "Facebook", medium: "social" }

  return DIRECT
}

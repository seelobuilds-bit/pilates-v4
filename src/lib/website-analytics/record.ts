import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { isAllowedWebsiteHost, type WebsiteTrackEvent } from "./ingest"
import { classifyWebsiteSource } from "./sources"
import { isBotUserAgent, parseUserAgent } from "./user-agent"

export type WebsiteTrackRequestMeta = {
  userAgent: string | null
  country: string | null
  city: string | null
  allowLocalHosts: boolean
}

export type WebsiteTrackOutcome =
  | "recorded"
  | "unknown_tracking_id"
  | "disabled"
  | "bot"
  | "other_site"
  | "not_tracked"

type CachedConfig = {
  studioId: string
  websiteUrl: string | null
  isEnabled: boolean
  trackPageViews: boolean
  trackClicks: boolean
  trackForms: boolean
  trackScrollDepth: boolean
  trackOutboundLinks: boolean
}

// Every page view looks the config up; a short per-instance cache keeps that off the database.
const CONFIG_CACHE_MS = 60_000
const configCache = new Map<string, { value: CachedConfig | null; expiresAt: number }>()

async function loadConfig(trackingId: string) {
  const cached = configCache.get(trackingId)
  if (cached && cached.expiresAt > Date.now()) return cached.value

  const value = await db.websiteAnalyticsConfig.findUnique({
    where: { trackingId },
    select: {
      studioId: true,
      websiteUrl: true,
      isEnabled: true,
      trackPageViews: true,
      trackClicks: true,
      trackForms: true,
      trackScrollDepth: true,
      trackOutboundLinks: true,
    },
  })
  if (configCache.size > 500) configCache.clear()
  configCache.set(trackingId, { value, expiresAt: Date.now() + CONFIG_CACHE_MS })
  return value
}

export function clearWebsiteTrackConfigCache() {
  configCache.clear()
}

function isTypeTracked(config: CachedConfig, event: WebsiteTrackEvent) {
  switch (event.type) {
    case "PAGE_VIEW":
      return config.trackPageViews
    case "CLICK":
      return config.trackClicks
    case "FORM_SUBMIT":
      return config.trackForms
    case "SCROLL_DEPTH":
      return config.trackScrollDepth
    case "OUTBOUND_LINK":
      // Booking-link clicks are how a website visit leads to a booking: always kept.
      return event.eventName === "booking_link" || config.trackOutboundLinks
    default:
      return true
  }
}

export function decodeGeoHeader(value: string | null) {
  if (!value) return null
  try {
    const decoded = decodeURIComponent(value).trim()
    return decoded ? decoded.slice(0, 100) : null
  } catch {
    return value.slice(0, 100)
  }
}

async function upsertVisitor(args: {
  studioId: string
  event: WebsiteTrackEvent
  meta: WebsiteTrackRequestMeta
  source: { source: string; medium: string }
  browser: string
  os: string
  device: string
}) {
  const { studioId, event, meta } = args
  const now = new Date()
  const isPageView = event.type === "PAGE_VIEW"
  const create: Prisma.WebsiteVisitorUncheckedCreateInput = {
    studioId,
    visitorId: event.visitorKey,
    firstVisit: now,
    lastVisit: now,
    totalVisits: 1,
    totalPageViews: isPageView ? 1 : 0,
    userAgent: meta.userAgent?.slice(0, 500) ?? null,
    browser: args.browser,
    os: args.os,
    device: args.device,
    country: meta.country,
    city: meta.city,
    firstSource: args.source.source,
    firstMedium: args.source.medium,
    firstCampaign: event.utmCampaign,
  }
  const update: Prisma.WebsiteVisitorUncheckedUpdateInput = {
    lastVisit: now,
    ...(isPageView ? { totalPageViews: { increment: 1 } } : {}),
    ...(isPageView && event.isNewSession ? { totalVisits: { increment: 1 } } : {}),
  }

  // The unique (studioId, visitorId) key makes this one INSERT ... ON CONFLICT, so a page view and
  // a click arriving together cannot create two visitors or fail.
  try {
    return await db.websiteVisitor.upsert({
      where: { studioId_visitorId: { studioId, visitorId: event.visitorKey } },
      create,
      update,
      select: { id: true, hasConverted: true, country: true },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return db.websiteVisitor.update({
        where: { studioId_visitorId: { studioId, visitorId: event.visitorKey } },
        data: update,
        select: { id: true, hasConverted: true, country: true },
      })
    }
    throw error
  }
}

export async function recordWebsiteEvent(
  event: WebsiteTrackEvent,
  meta: WebsiteTrackRequestMeta
): Promise<WebsiteTrackOutcome> {
  if (isBotUserAgent(meta.userAgent)) return "bot"

  const config = await loadConfig(event.trackingId)
  if (!config) return "unknown_tracking_id"
  if (!config.isEnabled) return "disabled"
  if (!isAllowedWebsiteHost(event.pageHost, config.websiteUrl, meta.allowLocalHosts)) return "other_site"
  if (!isTypeTracked(config, event)) return "not_tracked"

  const agent = parseUserAgent(meta.userAgent, event.maxTouchPoints)
  const source = classifyWebsiteSource({
    pageUrl: event.rawPageUrl,
    referrer: event.referrer,
    utmSource: event.utmSource,
    utmMedium: event.utmMedium,
    userAgent: agent,
  })

  const visitor = await upsertVisitor({
    studioId: config.studioId,
    event,
    meta,
    source,
    browser: agent.browser,
    os: agent.os,
    device: agent.device,
  })

  // The first page view of a visit carries where the visit came from. Page views take no name or
  // data from the sender, so nobody can plant a fake visit start or source.
  const startsVisit = event.type === "PAGE_VIEW" && event.isNewSession
  const isPageView = event.type === "PAGE_VIEW"
  await db.websiteEvent.create({
    data: {
      studioId: config.studioId,
      visitorId: visitor.id,
      type: event.type,
      pageUrl: event.pageUrl,
      pageTitle: event.pageTitle,
      pagePath: event.pagePath,
      eventName: startsVisit ? "session_start" : isPageView ? null : event.eventName,
      eventData: startsVisit
        ? JSON.stringify({ source: source.source, medium: source.medium, device: agent.device })
        : isPageView
          ? null
          : event.eventData,
      elementId: event.elementId,
      elementClass: event.elementClass,
      elementText: event.elementText,
      scrollDepth: event.type === "SCROLL_DEPTH" ? event.scrollDepth : null,
      referrer: event.referrer,
      utmSource: event.utmSource,
      utmMedium: event.utmMedium,
      utmCampaign: event.utmCampaign,
      utmTerm: event.utmTerm,
      utmContent: event.utmContent,
      sessionId: event.sessionId,
    },
  })

  if (!visitor.country && meta.country) {
    await db.websiteVisitor.update({
      where: { id: visitor.id },
      data: { country: meta.country, city: meta.city },
    })
  }

  if (event.type === "CONVERSION" && !visitor.hasConverted) {
    await db.websiteVisitor.update({
      where: { id: visitor.id },
      data: { hasConverted: true, convertedAt: new Date() },
    })
  }

  return "recorded"
}

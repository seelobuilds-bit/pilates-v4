import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { fetchWebsiteAnalyticsSnapshot } from "./query"
import {
  buildWebsiteAnalyticsFallbackPayload,
  buildWebsiteAnalyticsPayload,
  toWebsiteAnalyticsRangePayload,
} from "./payload"
import { resolveWebsiteAnalyticsRange } from "./reporting"
import { normalizeWebsiteUrl } from "./ingest"
import { clearWebsiteTrackConfigCache } from "./record"
import { resolveStudioTimeZone } from "@/lib/timezone"

export class WebsiteConfigInputError extends Error {}

export async function buildWebsiteAnalyticsResponse(args: {
  studioId: string
  requestedPeriod: string | null | undefined
  dataType: string | null | undefined
}) {
  const { studioId, requestedPeriod } = args
  const dataType = args.dataType || "overview"
  const { period, startDate, endDate } = resolveWebsiteAnalyticsRange(requestedPeriod)

  try {
    let config = await db.websiteAnalyticsConfig.findUnique({
      where: { studioId },
    })

    if (!config) {
      config = await db.websiteAnalyticsConfig.create({
        data: {
          studioId,
        },
      })
    }

    if (dataType === "config") {
      return NextResponse.json({ config })
    }

    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: { timezone: true, country: true },
    })
    const analytics = await fetchWebsiteAnalyticsSnapshot({
      studioId,
      startDate,
      endDate,
      period,
      timeZone: resolveStudioTimeZone({ studioTimeZone: studio?.timezone, country: studio?.country }),
    })

    return NextResponse.json({
      config,
      range: toWebsiteAnalyticsRangePayload({ period, startDate, endDate }),
      analytics: buildWebsiteAnalyticsPayload(analytics),
    })
  } catch (error) {
    console.error("Failed to fetch website analytics:", error)
    return NextResponse.json({
      config: null,
      range: toWebsiteAnalyticsRangePayload({ period, startDate, endDate }),
      analytics: buildWebsiteAnalyticsFallbackPayload(),
      partial: true,
      warning: "Website analytics are temporarily unavailable. Retry in a moment.",
    })
  }
}

export async function upsertWebsiteAnalyticsConfig(args: {
  studioId: string
  body: Record<string, unknown>
}) {
  const { studioId, body } = args
  const {
    websiteUrl,
    platform,
    isEnabled,
    trackPageViews,
    trackClicks,
    trackForms,
    trackScrollDepth,
    trackOutboundLinks,
    conversionGoals,
  } = body

  // Stored as https://host so the tracker can tell the studio's own site from copies of it.
  let cleanWebsiteUrl: string | null | undefined = undefined
  if (websiteUrl !== undefined) {
    const raw = typeof websiteUrl === "string" ? websiteUrl.trim() : ""
    cleanWebsiteUrl = raw ? normalizeWebsiteUrl(raw) : null
    if (raw && !cleanWebsiteUrl) {
      throw new WebsiteConfigInputError("Enter your website address, for example https://yourstudio.com")
    }
  }

  const config = await db.websiteAnalyticsConfig.upsert({
    where: { studioId },
    update: {
      ...(cleanWebsiteUrl !== undefined && { websiteUrl: cleanWebsiteUrl }),
      ...(platform !== undefined && { platform: platform as string | null }),
      ...(isEnabled !== undefined && { isEnabled: Boolean(isEnabled) }),
      ...(trackPageViews !== undefined && { trackPageViews: Boolean(trackPageViews) }),
      ...(trackClicks !== undefined && { trackClicks: Boolean(trackClicks) }),
      ...(trackForms !== undefined && { trackForms: Boolean(trackForms) }),
      ...(trackScrollDepth !== undefined && { trackScrollDepth: Boolean(trackScrollDepth) }),
      ...(trackOutboundLinks !== undefined && { trackOutboundLinks: Boolean(trackOutboundLinks) }),
      ...(conversionGoals !== undefined && { conversionGoals: JSON.stringify(conversionGoals) }),
    },
    create: {
      studioId,
      ...(cleanWebsiteUrl !== undefined && { websiteUrl: cleanWebsiteUrl }),
      ...(platform !== undefined && { platform: platform as string | null }),
    },
  })
  clearWebsiteTrackConfigCache()
  return config
}

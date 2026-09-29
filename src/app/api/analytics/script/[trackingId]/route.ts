import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAppBaseUrl } from "@/lib/studio-links"
import { buildWebsiteTrackerScript } from "@/lib/website-analytics/tracker-script"

const SCRIPT_HEADERS = {
  "Content-Type": "application/javascript; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
}

// The host the browser asked for (nextUrl can report the server's own name instead).
function scriptOrigin(request: NextRequest) {
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").split(",")[0].trim()
  const proto = (request.headers.get("x-forwarded-proto") || request.nextUrl.protocol.replace(/:$/, "")).split(",")[0].trim()
  if (/^[a-z0-9.-]+(:\d+)?$/i.test(host) && (proto === "https" || proto === "http")) {
    return `${proto}://${host.toLowerCase()}`
  }
  return getAppBaseUrl(request.nextUrl.origin)
}

// GET - Serve the tracking script
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ trackingId: string }> }
) {
  const { trackingId } = await params

  const config = /^[A-Za-z0-9_-]{6,64}$/.test(trackingId)
    ? await db.websiteAnalyticsConfig.findUnique({
        where: { trackingId },
        select: {
          trackingId: true,
          isEnabled: true,
          trackPageViews: true,
          trackClicks: true,
          trackForms: true,
          trackScrollDepth: true,
          trackOutboundLinks: true,
          studio: { select: { subdomain: true } },
        },
      })
    : null

  if (!config || !config.isEnabled) {
    return new NextResponse("/* CURRENT analytics: unknown or switched-off tracking id */", {
      status: 404,
      headers: { ...SCRIPT_HEADERS, "Cache-Control": "public, max-age=60" },
    })
  }

  // Events go back to the address this script was loaded from (www.thecurrent.app live), never
  // to an address that redirects: browsers may drop a beacon that has to follow a redirect.
  const origin = scriptOrigin(request)

  const script = buildWebsiteTrackerScript({
    trackingId: config.trackingId,
    endpoint: `${origin}/api/analytics/track`,
    bookingOrigin: origin,
    studioSubdomain: config.studio.subdomain,
    allowLocalHosts: process.env.NODE_ENV !== "production",
    trackPageViews: config.trackPageViews,
    trackClicks: config.trackClicks,
    trackForms: config.trackForms,
    trackScrollDepth: config.trackScrollDepth,
    trackOutboundLinks: config.trackOutboundLinks,
  })

  return new NextResponse(script, {
    headers: {
      ...SCRIPT_HEADERS,
      // Short, so a fix or a settings change reaches every site within minutes.
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=86400",
    },
  })
}

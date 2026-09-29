import { NextRequest, NextResponse } from "next/server"
import { parseWebsiteTrackPayload, WEBSITE_TRACK_MAX_BODY_BYTES } from "@/lib/website-analytics/ingest"
import { decodeGeoHeader, recordWebsiteEvent } from "@/lib/website-analytics/record"

// Called by the tracking script on studios' own websites (sendBeacon, plain text, no cookies).
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
}

function reply(status: number, body?: Record<string, unknown>) {
  if (!body) return new NextResponse(null, { status, headers: CORS_HEADERS })
  return NextResponse.json(body, { status, headers: CORS_HEADERS })
}

// POST - Record one website event
export async function POST(request: NextRequest) {
  let raw: string
  try {
    raw = await request.text()
  } catch {
    return reply(400, { error: "Unreadable body" })
  }
  if (!raw || raw.length > WEBSITE_TRACK_MAX_BODY_BYTES) {
    return reply(400, { error: "Missing required fields" })
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return reply(400, { error: "Invalid JSON" })
  }

  const event = parseWebsiteTrackPayload(parsed)
  if (!event) {
    return reply(400, { error: "Missing required fields" })
  }

  try {
    const outcome = await recordWebsiteEvent(event, {
      userAgent: request.headers.get("user-agent"),
      country: decodeGeoHeader(request.headers.get("x-vercel-ip-country")),
      city: decodeGeoHeader(request.headers.get("x-vercel-ip-city")),
      allowLocalHosts: process.env.NODE_ENV !== "production",
    })
    if (outcome === "unknown_tracking_id" || outcome === "disabled") {
      return reply(404, { error: "Invalid tracking ID" })
    }
    return reply(202, { tracked: outcome === "recorded" })
  } catch (error) {
    console.error("Failed to track website event:", error)
    return reply(500, { error: "Failed to track event" })
  }
}

// OPTIONS - CORS preflight (older copies of the script sent JSON with fetch)
export async function OPTIONS() {
  return reply(204)
}

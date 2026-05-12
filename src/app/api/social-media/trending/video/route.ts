import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

const ALLOWED_VIDEO_HOSTS = [
  "cdninstagram.com",
  "fbcdn.net",
  "instagram.com",
  "tiktokcdn.com",
  "tiktokv.com",
  "tiktok.com",
  "byteoversea.com",
  "bytefcdn-oversea.com",
  "muscdn.com",
  "apify.com",
  "apifyusercontent.com",
]

function isAllowedVideoUrl(value: string | null) {
  if (!value) return false

  try {
    const url = new URL(value)
    if (url.protocol !== "https:") return false
    const host = url.hostname.toLowerCase()
    return ALLOWED_VIDEO_HOSTS.some((allowedHost) => host === allowedHost || host.endsWith(`.${allowedHost}`))
  } catch {
    return false
  }
}

export async function GET(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const disabledResponse = await requireSocialFeatureGate(session.user.studioId)
  if (disabledResponse) return disabledResponse

  const url = request.nextUrl.searchParams.get("url")
  if (!isAllowedVideoUrl(url)) {
    return NextResponse.json({ error: "Unsupported video source" }, { status: 400 })
  }

  const upstream = await fetch(url as string, {
    headers: {
      ...(request.headers.get("range") ? { Range: request.headers.get("range") as string } : {}),
      "User-Agent": "Mozilla/5.0",
    },
  })

  if (!upstream.ok && upstream.status !== 206) {
    return NextResponse.json({ error: "Video preview unavailable" }, { status: upstream.status })
  }

  const headers = new Headers()
  const contentType = upstream.headers.get("content-type")
  const contentLength = upstream.headers.get("content-length")
  const contentRange = upstream.headers.get("content-range")
  const acceptRanges = upstream.headers.get("accept-ranges")

  if (contentType) headers.set("content-type", contentType)
  if (contentLength) headers.set("content-length", contentLength)
  if (contentRange) headers.set("content-range", contentRange)
  if (acceptRanges) headers.set("accept-ranges", acceptRanges)
  headers.set("cache-control", "private, max-age=300")

  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers,
  })
}

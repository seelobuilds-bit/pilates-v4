import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"

const ALLOWED_VIDEO_HOSTS = [
  "cdninstagram.com",
  "fbcdn.net",
  "instagram.com",
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "tiktokcdn-eu.com",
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

  // Follow redirects by hand so every hop is checked against the allowed hosts (November 2026).
  let currentUrl = url as string
  let upstream: Response | null = null
  for (let hop = 0; hop <= 3; hop += 1) {
    const response = await fetch(currentUrl, {
      redirect: "manual",
      headers: {
        ...(request.headers.get("range") ? { Range: request.headers.get("range") as string } : {}),
        "User-Agent": "Mozilla/5.0",
      },
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location")
      const next = location ? new URL(location, currentUrl).toString() : null
      if (!next || !isAllowedVideoUrl(next) || hop === 3) {
        return NextResponse.json({ error: "Video preview unavailable" }, { status: 502 })
      }
      currentUrl = next
      continue
    }
    upstream = response
    break
  }

  if (!upstream || (!upstream.ok && upstream.status !== 206)) {
    return NextResponse.json({ error: "Video preview unavailable" }, { status: upstream?.status || 502 })
  }

  // Only ever hand back a video. Anything else (for example an HTML page) would run on our own
  // address with the signed-in owner's cookies.
  const contentType = (upstream.headers.get("content-type") || "").toLowerCase()
  const servedType = contentType.startsWith("video/")
    ? contentType
    : contentType.startsWith("application/octet-stream") || contentType.startsWith("binary/octet-stream") || contentType === ""
      ? "video/mp4"
      : null
  if (!servedType) {
    return NextResponse.json({ error: "Not a video" }, { status: 415 })
  }

  const headers = new Headers()
  const contentLength = upstream.headers.get("content-length")
  const contentRange = upstream.headers.get("content-range")
  const acceptRanges = upstream.headers.get("accept-ranges")

  headers.set("content-type", servedType)
  if (contentLength) headers.set("content-length", contentLength)
  if (contentRange) headers.set("content-range", contentRange)
  if (acceptRanges) headers.set("accept-ranges", acceptRanges)
  headers.set("cache-control", "private, max-age=300")
  headers.set("x-content-type-options", "nosniff")
  headers.set("content-security-policy", "sandbox; default-src 'none'")
  headers.set("content-disposition", 'inline; filename="preview.mp4"')

  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers,
  })
}

import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import {
  isLinkPreviewAgent,
  newQrVisitorId,
  normalizeQrShortCode,
  normalizeQrVisitorId,
  qrAttributionCookieName,
  qrAttributionCookieValue,
  qrScanDevice,
  QR_ATTRIBUTION_DAYS,
  QR_VISITOR_COOKIE,
  QR_VISITOR_COOKIE_DAYS,
} from "@/lib/qr-code-logic"
import { isMissingQrCodeTable, resolveQrScanTarget } from "@/lib/qr-codes"
import { getAppBaseUrl } from "@/lib/studio-links"

// The short link inside a printed QR code ("thecurrent.app/q/k7q2mxp4"). It counts the scan,
// remembers the code for 30 days so a sign-up can be counted, and opens where the code points.
// No IP address is stored: people are told apart by a random id in a first-party cookie.

export const dynamic = "force-dynamic"

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" }

function plain(message: string, status: number) {
  return new NextResponse(message, { status, headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8" } })
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: rawCode } = await params
  const shortCode = normalizeQrShortCode(rawCode)
  if (!shortCode) return plain("This QR code link is not valid.", 404)

  const code = await db.qrCode
    .findUnique({ where: { shortCode }, include: { studio: { select: { subdomain: true } } } })
    .catch((error) => {
      if (!isMissingQrCodeTable(error)) console.error("Failed to open QR code:", error)
      return null
    })
  if (!code) return plain("This QR code link is not valid.", 404)

  const userAgent = request.headers.get("user-agent")
  const device = qrScanDevice(userAgent)
  const target = await resolveQrScanTarget(code, code.studio.subdomain, device).catch((error) => {
    console.error("Failed to resolve QR code target:", error)
    return `/${encodeURIComponent(code.studio.subdomain)}/book`
  })
  const response = NextResponse.redirect(new URL(target, getAppBaseUrl(request.nextUrl.origin)), { status: 302, headers: NO_STORE })

  if (isLinkPreviewAgent(userAgent)) return response

  const secure = process.env.NODE_ENV === "production"
  const visitorId = normalizeQrVisitorId(request.cookies.get(QR_VISITOR_COOKIE)?.value) || newQrVisitorId()
  response.cookies.set(QR_VISITOR_COOKIE, visitorId, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: QR_VISITOR_COOKIE_DAYS * 24 * 60 * 60,
  })
  // Only live codes are remembered for sign-ups; a paused code still counts its scans.
  if (!code.pausedAt && !code.archivedAt) {
    response.cookies.set(qrAttributionCookieName(code.studioId), qrAttributionCookieValue(code.shortCode), {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: QR_ATTRIBUTION_DAYS * 24 * 60 * 60,
    })
  }
  await db.qrCodeScan
    .create({ data: { qrCodeId: code.id, studioId: code.studioId, visitorId, device } })
    .catch((error) => console.error("Failed to count QR code scan:", error))
  return response
}

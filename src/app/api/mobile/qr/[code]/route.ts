import { NextRequest, NextResponse } from "next/server"
import { appLinkBaseUrl } from "@/lib/app-links"
import { db } from "@/lib/db"
import { normalizeQrShortCode, parseQrAppScreens } from "@/lib/qr-code-logic"
import { isMissingQrCodeTable, resolveQrAppOpenForCode } from "@/lib/qr-codes"
import { getAppBaseUrl } from "@/lib/studio-links"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

// A studio's phone app opened a scanned QR code link (www.thecurrent.app/{studio}/q/{code}) instead
// of the browser. The app asks here what to show: one class, the timetable, a special offer, the
// Shop with a discount code, or the web page. The offer and discount screens are part of the new
// member look, so they are offered only while the studio's apps.memberNewLook switch is on.
// No sign-in needed: a QR code is public, and the app asks for sign-in itself before booking.
//
// The scan is counted here only when the app shows the screen itself. For "web" the app opens the
// short link /q/{code} in the browser, which counts the scan and remembers it for sign-ups as today.
// The apps never claim the bare /q/ link, so that never loops back into the app.

export const dynamic = "force-dynamic"

const NO_STORE = { "cache-control": "no-store" }

export async function POST(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: rawCode } = await params
  const shortCode = normalizeQrShortCode(rawCode)
  if (!shortCode) return NextResponse.json({ error: "This QR code link is not valid." }, { status: 404, headers: NO_STORE })

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const appSubdomain = typeof body?.studioSubdomain === "string" ? body.studioSubdomain.trim().toLowerCase() : ""
  const device = body?.device === "ios" || body?.device === "android" ? body.device : "other"
  const screens = parseQrAppScreens(body?.screens)
  const webUrl = `${appLinkBaseUrl(getAppBaseUrl(request.nextUrl.origin))}/q/${shortCode}`

  const code = await db.qrCode
    .findUnique({ where: { shortCode }, include: { studio: { select: { subdomain: true } } } })
    .catch((error) => {
      if (!isMissingQrCodeTable(error)) console.error("Failed to open QR code in the app:", error)
      return null
    })
  if (!code) return NextResponse.json({ error: "This QR code link is not valid." }, { status: 404, headers: NO_STORE })

  if ((screens.has("offer") || screens.has("discount")) && !(await isStudioFeatureOn(code.studioId, "apps.memberNewLook").catch(() => false))) {
    screens.delete("offer")
    screens.delete("discount")
  }

  const target = await resolveQrAppOpenForCode(code, code.studio.subdomain, device, { subdomain: appSubdomain, screens }).catch(
    (error) => {
      console.error("Failed to resolve QR code for the app:", error)
      return { open: "web" as const }
    }
  )

  if (target.open !== "web") {
    await db.qrCodeScan
      .create({ data: { qrCodeId: code.id, studioId: code.studioId, visitorId: null, device } })
      .catch((error) => console.error("Failed to count QR code scan from the app:", error))
  }

  return NextResponse.json({ ...target, studioSubdomain: code.studio.subdomain, webUrl }, { headers: NO_STORE })
}

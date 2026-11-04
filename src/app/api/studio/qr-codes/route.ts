import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { createQrShortCode, parseQrCodeForm, QrCodeInputError } from "@/lib/qr-code-logic"
import {
  isMissingQrCodeTable,
  loadQrCodeChoices,
  loadQrCodeStats,
  loadQrStudioSubdomain,
  presentQrCode,
  qrFormScope,
  QR_CODES_SCHEMA_PENDING_MESSAGE,
} from "@/lib/qr-codes"
import { requireQrCodeStudioAccess } from "@/lib/qr-code-studio"
import { getSession } from "@/lib/session"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

const NO_STORE = { "Cache-Control": "private, no-store" }

function schemaPending() {
  return NextResponse.json({ error: QR_CODES_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409, headers: NO_STORE })
}

// Marketing > Offers > QR codes. ?probe=1 only says whether the section is switched on, so the
// Offers page can hide it for studios that don't have it.
export async function GET(request: NextRequest) {
  try {
    if (request.nextUrl.searchParams.get("probe") === "1") {
      const session = await getSession()
      if (!session?.user?.studioId || session.user.role !== "OWNER") return NextResponse.json({ enabled: false }, { headers: NO_STORE })
      const marketingOff = await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")
      const enabled = !marketingOff && (await isStudioFeatureOn(session.user.studioId, "offers.qrCodes"))
      return NextResponse.json({ enabled }, { headers: NO_STORE })
    }

    const access = await requireQrCodeStudioAccess()
    if ("response" in access) return access.response
    const choices = await loadQrCodeChoices(access.studioId)
    if (!choices) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const codes = await db.qrCode.findMany({
      where: { studioId: access.studioId, archivedAt: null },
      orderBy: { createdAt: "desc" },
    })
    const [stats, subdomain] = await Promise.all([loadQrCodeStats(access.studioId, codes), loadQrStudioSubdomain(access.studioId)])
    return NextResponse.json(
      { codes: codes.map((code) => presentQrCode(code, stats.get(code.id), subdomain)), ...choices },
      { headers: NO_STORE }
    )
  } catch (error) {
    if (isMissingQrCodeTable(error)) return schemaPending()
    console.error("Failed to load QR codes:", error)
    return NextResponse.json({ error: "QR codes could not be loaded. Please try again." }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await requireQrCodeStudioAccess()
    if ("response" in access) return access.response
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Send the QR code details." }, { status: 400 })
    }
    const choices = await loadQrCodeChoices(access.studioId)
    if (!choices) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const fields = parseQrCodeForm(body as Record<string, unknown>, qrFormScope(choices))

    // A clash of short codes is very unlikely; try a few times before giving up.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const code = await db.qrCode.create({
          data: { studioId: access.studioId, shortCode: createQrShortCode(), createdById: access.userId || null, ...fields },
        })
        const subdomain = await loadQrStudioSubdomain(access.studioId)
        return NextResponse.json({ code: presentQrCode(code, undefined, subdomain) }, { status: 201, headers: NO_STORE })
      } catch (error) {
        if (!(error instanceof Error && "code" in error && (error as { code?: string }).code === "P2002")) throw error
      }
    }
    return NextResponse.json({ error: "The QR code could not be saved. Please try again." }, { status: 500 })
  } catch (error) {
    if (error instanceof QrCodeInputError) return NextResponse.json({ error: error.message }, { status: 400 })
    if (isMissingQrCodeTable(error)) return schemaPending()
    console.error("Failed to create QR code:", error)
    return NextResponse.json({ error: "The QR code could not be saved. Please try again." }, { status: 500 })
  }
}

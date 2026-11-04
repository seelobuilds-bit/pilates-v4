import { NextRequest, NextResponse } from "next/server"
import QRCode from "qrcode"
import { db } from "@/lib/db"
import { qrDownloadFileName } from "@/lib/qr-code-logic"
import { isMissingQrCodeTable, loadQrStudioSubdomain, qrCodeShortUrl } from "@/lib/qr-codes"
import { requireQrCodeStudioAccess } from "@/lib/qr-code-studio"

export const runtime = "nodejs"

// Print-ready QR code image: SVG (any size, for designers) or a large PNG (2000 px).
// ?download=1 saves it as a file; without it the image shows in the dashboard.
export async function GET(request: NextRequest, { params }: { params: Promise<{ qrCodeId: string }> }) {
  try {
    const access = await requireQrCodeStudioAccess()
    if ("response" in access) return access.response
    const { qrCodeId } = await params
    const code = await db.qrCode.findFirst({
      where: { id: qrCodeId, studioId: access.studioId, archivedAt: null },
      select: { name: true, shortCode: true },
    })
    if (!code) return NextResponse.json({ error: "QR code not found" }, { status: 404 })

    const format = request.nextUrl.searchParams.get("format") === "png" ? "png" : "svg"
    const download = request.nextUrl.searchParams.get("download") === "1"
    const url = qrCodeShortUrl(code.shortCode, await loadQrStudioSubdomain(access.studioId))
    // "Q" survives a crease or a bit of dirt on a leaflet; a four-module quiet zone is the print standard.
    const options = { errorCorrectionLevel: "Q" as const, margin: 4, color: { dark: "#000000", light: "#ffffff" } }
    const headers: Record<string, string> = { "Cache-Control": "private, no-store" }
    if (download) headers["Content-Disposition"] = `attachment; filename="${qrDownloadFileName(code.name, format)}"`

    if (format === "png") {
      const png = await QRCode.toBuffer(url, { ...options, type: "png", width: 2000 })
      return new NextResponse(new Uint8Array(png), { headers: { ...headers, "Content-Type": "image/png" } })
    }
    const svg = await QRCode.toString(url, { ...options, type: "svg" })
    return new NextResponse(svg, { headers: { ...headers, "Content-Type": "image/svg+xml; charset=utf-8" } })
  } catch (error) {
    if (isMissingQrCodeTable(error)) {
      return NextResponse.json({ error: "QR codes need a database update first.", code: "SCHEMA_PENDING" }, { status: 409 })
    }
    console.error("Failed to draw QR code:", error)
    return NextResponse.json({ error: "The QR code image could not be made." }, { status: 500 })
  }
}

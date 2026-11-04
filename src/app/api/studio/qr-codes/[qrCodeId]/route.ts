import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { parseQrCodeForm, QrCodeInputError } from "@/lib/qr-code-logic"
import {
  isMissingQrCodeTable,
  loadQrCodeChoices,
  loadQrStudioSubdomain,
  presentQrCode,
  qrFormScope,
  QR_CODES_SCHEMA_PENDING_MESSAGE,
} from "@/lib/qr-codes"
import { requireQrCodeStudioAccess } from "@/lib/qr-code-studio"

const NO_STORE = { "Cache-Control": "private, no-store" }

type Params = { params: Promise<{ qrCodeId: string }> }

function errorResponse(error: unknown, action: string) {
  if (error instanceof QrCodeInputError) return NextResponse.json({ error: error.message }, { status: 400 })
  if (isMissingQrCodeTable(error)) {
    return NextResponse.json({ error: QR_CODES_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409 })
  }
  console.error(`Failed to ${action} QR code:`, error)
  return NextResponse.json({ error: "The QR code could not be saved. Please try again." }, { status: 500 })
}

// The customers who signed up after scanning this code, newest first, with their bookings since.
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const access = await requireQrCodeStudioAccess()
    if ("response" in access) return access.response
    const { qrCodeId } = await params
    const code = await db.qrCode.findFirst({ where: { id: qrCodeId, studioId: access.studioId }, select: { id: true } })
    if (!code) return NextResponse.json({ error: "QR code not found" }, { status: 404 })
    const signups = await db.qrCodeSignup.findMany({
      where: { qrCodeId: code.id, studioId: access.studioId },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { id: true, createdAt: true, client: { select: { id: true, firstName: true, lastName: true, email: true } } },
    })
    const bookingCounts = signups.length
      ? await db.booking.groupBy({
          by: ["clientId"],
          where: {
            studioId: access.studioId,
            clientId: { in: signups.map((signup) => signup.client.id) },
            status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW"] },
            isPrimarySeat: true,
          },
          _count: { _all: true },
        })
      : []
    const bookingsByClient = new Map(bookingCounts.map((row) => [row.clientId, row._count._all]))
    return NextResponse.json(
      {
        signups: signups.map((signup) => ({
          id: signup.id,
          signedUpAt: signup.createdAt.toISOString(),
          bookings: bookingsByClient.get(signup.client.id) || 0,
          client: {
            id: signup.client.id,
            name: [signup.client.firstName, signup.client.lastName].filter(Boolean).join(" ") || signup.client.email,
            email: signup.client.email,
          },
        })),
      },
      { headers: NO_STORE }
    )
  } catch (error) {
    if (isMissingQrCodeTable(error)) {
      return NextResponse.json({ error: QR_CODES_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409 })
    }
    console.error("Failed to load QR code sign-ups:", error)
    return NextResponse.json({ error: "Sign-ups could not be loaded." }, { status: 500 })
  }
}

// Edit where a code points (the printed code stays the same), or pause and restart it.
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const access = await requireQrCodeStudioAccess()
    if ("response" in access) return access.response
    const { qrCodeId } = await params
    const existing = await db.qrCode.findFirst({ where: { id: qrCodeId, studioId: access.studioId, archivedAt: null } })
    if (!existing) return NextResponse.json({ error: "QR code not found" }, { status: 404 })
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Send the QR code details." }, { status: 400 })
    }
    const input = body as Record<string, unknown>

    if (Object.keys(input).length === 1 && typeof input.paused === "boolean") {
      const code = await db.qrCode.update({ where: { id: existing.id }, data: { pausedAt: input.paused ? existing.pausedAt || new Date() : null } })
      return NextResponse.json({ code: presentQrCode(code, undefined, await loadQrStudioSubdomain(access.studioId)) }, { headers: NO_STORE })
    }

    const choices = await loadQrCodeChoices(access.studioId)
    if (!choices) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const scope = qrFormScope(choices)
    // Keep what the code already points at even if it is no longer offered for new codes.
    const keep = (list: string[], id: string | null) => (id && !list.includes(id) ? [...list, id] : list)
    const fields = parseQrCodeForm(input, {
      locationIds: scope.locationIds,
      eventSessionIds: keep(scope.eventSessionIds, existing.classSessionId),
      specialOfferIds: keep(scope.specialOfferIds, existing.specialOfferId),
      promotionIds: keep(scope.promotionIds, existing.promotionId),
    })
    const code = await db.qrCode.update({ where: { id: existing.id }, data: fields })
    return NextResponse.json({ code: presentQrCode(code, undefined, await loadQrStudioSubdomain(access.studioId)) }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error, "update")
  }
}

// Deleting keeps the figures and the rows; a printed copy then opens the plain booking page.
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const access = await requireQrCodeStudioAccess()
    if ("response" in access) return access.response
    const { qrCodeId } = await params
    const result = await db.qrCode.updateMany({
      where: { id: qrCodeId, studioId: access.studioId, archivedAt: null },
      data: { archivedAt: new Date() },
    })
    if (result.count === 0) return NextResponse.json({ error: "QR code not found" }, { status: 404 })
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error, "delete")
  }
}

import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { parseSpecialOfferAdminFields } from "@/lib/special-offer-admin"
import {
  SPECIAL_OFFERS_SCHEMA_PENDING_MESSAGE,
  loadSpecialOfferAdminScope,
  loadSpecialOfferStats,
  presentSpecialOffer,
  requireSpecialOfferStudioAccess,
} from "@/lib/special-offer-studio"
import {
  isMissingSpecialOfferTable,
  specialOfferErrorResponse,
  type SpecialOfferRecord,
} from "@/lib/special-offers"

const NO_STORE = { "Cache-Control": "private, no-store" }

function errorResponse(error: unknown, fallback: string) {
  const offerError = specialOfferErrorResponse(error)
  if (offerError) return NextResponse.json({ error: offerError.error, code: offerError.code }, { status: offerError.status })
  if (isMissingSpecialOfferTable(error)) {
    return NextResponse.json({ error: SPECIAL_OFFERS_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409 })
  }
  console.error(fallback, error)
  return NextResponse.json({ error: fallback }, { status: 500 })
}

// One offer with everyone who used it (newest first).
export async function GET(_request: NextRequest, { params }: { params: Promise<{ offerId: string }> }) {
  try {
    const access = await requireSpecialOfferStudioAccess()
    if ("response" in access) return access.response
    const { offerId } = await params
    const offer = await db.specialOffer.findFirst({ where: { id: offerId, studioId: access.studioId } })
    if (!offer) return NextResponse.json({ error: "Offer not found" }, { status: 404 })
    const loaded = await loadSpecialOfferAdminScope(access.studioId)
    if (!loaded) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const [stats, uses] = await Promise.all([
      loadSpecialOfferStats(access.studioId, [offer.id]),
      db.specialOfferRedemption.findMany({
        where: { offerId: offer.id, studioId: access.studioId, status: { in: ["REDEEMED", "RELEASED"] }, redeemedAt: { not: null } },
        orderBy: { redeemedAt: "desc" },
        take: 500,
        select: {
          id: true,
          status: true,
          amountMinor: true,
          currency: true,
          locationId: true,
          redeemedAt: true,
          releasedAt: true,
          client: { select: { id: true, firstName: true, lastName: true, email: true } },
          payment: { select: { status: true, refundedAmount: true } },
        },
      }),
    ])
    const locationNames = new Map(loaded.scope.locations.map((location) => [location.id, location.name]))
    return NextResponse.json(
      {
        offer: presentSpecialOffer(offer as SpecialOfferRecord & { createdAt: Date }, {
          subdomain: loaded.subdomain,
          stats: stats.get(offer.id),
          locationNames,
        }),
        uses: uses.map((use) => ({
          id: use.id,
          status: use.status,
          refunded: use.status === "RELEASED",
          amountMinor: use.amountMinor,
          currency: use.currency,
          locationName: use.locationId ? locationNames.get(use.locationId) || "Location" : null,
          usedAt: use.redeemedAt?.toISOString() || null,
          client: {
            id: use.client.id,
            name: `${use.client.firstName} ${use.client.lastName}`.trim(),
            email: use.client.email,
          },
        })),
      },
      { headers: NO_STORE }
    )
  } catch (error) {
    return errorResponse(error, "The offer could not be loaded. Please try again.")
  }
}

// Edit an offer, or { action: "end" } to stop it straight away.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ offerId: string }> }) {
  try {
    const access = await requireSpecialOfferStudioAccess()
    if ("response" in access) return access.response
    const { offerId } = await params
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Send the offer details." }, { status: 400 })
    }
    const existing = await db.specialOffer.findFirst({ where: { id: offerId, studioId: access.studioId } })
    if (!existing) return NextResponse.json({ error: "Offer not found" }, { status: 404 })
    const loaded = await loadSpecialOfferAdminScope(access.studioId)
    if (!loaded) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

    const record = body as Record<string, unknown>
    const data =
      record.action === "end"
        ? { endedAt: existing.endedAt || new Date() }
        : record.action === "reopen"
          ? { endedAt: null }
          : parseSpecialOfferAdminFields(record, loaded.scope)
    const offer = await db.specialOffer.update({ where: { id: existing.id }, data })
    const stats = await loadSpecialOfferStats(access.studioId, [offer.id])
    const locationNames = new Map(loaded.scope.locations.map((location) => [location.id, location.name]))
    return NextResponse.json(
      {
        offer: presentSpecialOffer(offer as SpecialOfferRecord & { createdAt: Date }, {
          subdomain: loaded.subdomain,
          stats: stats.get(offer.id),
          locationNames,
        }),
      },
      { headers: NO_STORE }
    )
  } catch (error) {
    return errorResponse(error, "The offer could not be saved. Please try again.")
  }
}

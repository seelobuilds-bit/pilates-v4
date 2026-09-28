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
  createSpecialOfferLinkToken,
  isMissingSpecialOfferTable,
  specialOfferErrorResponse,
  type SpecialOfferRecord,
} from "@/lib/special-offers"

const NO_STORE = { "Cache-Control": "private, no-store" }

export async function GET() {
  try {
    const access = await requireSpecialOfferStudioAccess()
    if ("response" in access) return access.response
    const loaded = await loadSpecialOfferAdminScope(access.studioId)
    if (!loaded) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

    const offers = await db.specialOffer.findMany({
      where: { studioId: access.studioId },
      orderBy: [{ createdAt: "desc" }],
    })
    const stats = await loadSpecialOfferStats(access.studioId, offers.map((offer) => offer.id))
    const locationNames = new Map(loaded.scope.locations.map((location) => [location.id, location.name]))
    return NextResponse.json(
      {
        offers: offers.map((offer) =>
          presentSpecialOffer(offer as SpecialOfferRecord & { createdAt: Date }, {
            subdomain: loaded.subdomain,
            stats: stats.get(offer.id),
            locationNames,
          })
        ),
        locations: loaded.scope.locations,
        classTypes: loaded.classTypes,
        segments: loaded.segments,
        timeZone: loaded.timeZone,
      },
      { headers: NO_STORE }
    )
  } catch (error) {
    if (isMissingSpecialOfferTable(error)) {
      return NextResponse.json({ error: SPECIAL_OFFERS_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409 })
    }
    console.error("Failed to load special offers:", error)
    return NextResponse.json({ error: "Offers could not be loaded. Please try again." }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await requireSpecialOfferStudioAccess()
    if ("response" in access) return access.response
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Send the offer details." }, { status: 400 })
    }
    const loaded = await loadSpecialOfferAdminScope(access.studioId)
    if (!loaded) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const fields = parseSpecialOfferAdminFields(body as Record<string, unknown>, loaded.scope)

    const offer = await db.specialOffer.create({
      data: {
        studioId: access.studioId,
        linkToken: createSpecialOfferLinkToken(),
        createdById: access.userId || null,
        ...fields,
      },
    })
    const locationNames = new Map(loaded.scope.locations.map((location) => [location.id, location.name]))
    return NextResponse.json(
      { offer: presentSpecialOffer(offer as SpecialOfferRecord & { createdAt: Date }, { subdomain: loaded.subdomain, locationNames }) },
      { status: 201, headers: NO_STORE }
    )
  } catch (error) {
    const offerError = specialOfferErrorResponse(error)
    if (offerError) return NextResponse.json({ error: offerError.error, code: offerError.code }, { status: offerError.status })
    if (isMissingSpecialOfferTable(error)) {
      return NextResponse.json({ error: SPECIAL_OFFERS_SCHEMA_PENDING_MESSAGE, code: "SCHEMA_PENDING" }, { status: 409 })
    }
    console.error("Failed to create special offer:", error)
    return NextResponse.json({ error: "The offer could not be saved. Please try again." }, { status: 500 })
  }
}

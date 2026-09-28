import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  previewPromotionForCheckout,
  promotionErrorResponse,
  promotionPurchaseTypeFromBookingType,
} from "@/lib/promotions"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid discount request" }, { status: 400 })
    }
    const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true } })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Sign in before applying a discount code" }, { status: 401 })
    }
    const locationId = typeof body.locationId === "string" ? body.locationId : ""
    const classTypeId = typeof body.classTypeId === "string" ? body.classTypeId : ""
    const subtotalMinor = Number(body.subtotalMinor)
    const currency = typeof body.currency === "string" ? body.currency : ""
    if (!locationId || !classTypeId || !Number.isSafeInteger(subtotalMinor) || subtotalMinor <= 0) {
      return NextResponse.json({ error: "Complete the checkout selection before applying a discount" }, { status: 400 })
    }
    const [location, classType] = await Promise.all([
      db.location.findFirst({ where: { id: locationId, studioId: studio.id }, select: { id: true } }),
      db.classType.findFirst({ where: { id: classTypeId, studioId: studio.id }, select: { id: true } }),
    ])
    if (!location || !classType) {
      return NextResponse.json({ error: "The selected checkout scope is invalid" }, { status: 400 })
    }
    const promotion = await previewPromotionForCheckout(body.code, {
      studioId: studio.id,
      clientId: decoded.clientId,
      bookingType: promotionPurchaseTypeFromBookingType(body.bookingType),
      locationId,
      classTypeId,
      currency,
      subtotalMinor,
      // Only one place in one class can be made free by a code; buying credits always needs a payment.
      allowFreeClass: body.checkout === "booking" && Number(body.places) === 1,
    })
    return NextResponse.json({ promotion })
  } catch (error) {
    const promotionError = promotionErrorResponse(error)
    if (promotionError) {
      return NextResponse.json(
        { error: promotionError.error, code: promotionError.code },
        { status: promotionError.status }
      )
    }
    console.error("Failed to validate promotion:", error)
    return NextResponse.json({ error: "Failed to validate discount code" }, { status: 500 })
  }
}

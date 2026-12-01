import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { promotionErrorResponse } from "@/lib/promotions"
import { PromotionPreviewRequestError, previewPromotionForRequest } from "@/lib/promotion-preview-request"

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
    const promotion = await previewPromotionForRequest(body, { studioId: studio.id, clientId: decoded.clientId })
    return NextResponse.json({ promotion })
  } catch (error) {
    if (error instanceof PromotionPreviewRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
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

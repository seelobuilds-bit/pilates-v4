import { NextRequest, NextResponse } from "next/server"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { isMobileViewAsSession } from "@/lib/mobile-view-as"
import { promotionErrorResponse } from "@/lib/promotions"
import { PromotionPreviewRequestError, previewPromotionForRequest } from "@/lib/promotion-preview-request"

// The phone apps' Shop checks a discount code (from a scanned QR code) against the pack or
// membership the member chose, before paying. The same check as the booking page's "Apply"
// (src/lib/promotion-preview-request.ts). Nothing is held or charged here: the app then pays with
// create-credit-purchase-intent, which checks and holds the code again, as on the website.

const NO_STORE = { "Cache-Control": "private, no-store" }

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) return NextResponse.json({ error: "Please sign in again." }, { status: 401, headers: NO_STORE })
    const decoded = auth.decoded
    if (decoded.actorType !== "CLIENT" || decoded.role !== "CLIENT" || isMobileViewAsSession(decoded)) {
      return NextResponse.json({ error: "Only members can use discount codes." }, { status: 403, headers: NO_STORE })
    }
    const body = await request.json().catch(() => null)
    const promotion = await previewPromotionForRequest(body, { studioId: auth.studio.id, clientId: decoded.clientId || decoded.sub })
    return NextResponse.json({ promotion }, { headers: NO_STORE })
  } catch (error) {
    if (error instanceof PromotionPreviewRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE })
    }
    const promotionError = promotionErrorResponse(error)
    if (promotionError) {
      return NextResponse.json({ error: promotionError.error, code: promotionError.code }, { status: promotionError.status, headers: NO_STORE })
    }
    console.error("Failed to check a discount code for the app:", error)
    return NextResponse.json({ error: "The discount code could not be checked. Please try again." }, { status: 500, headers: NO_STORE })
  }
}

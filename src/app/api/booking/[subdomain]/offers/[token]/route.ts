import { NextRequest, NextResponse } from "next/server"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"
import { getBookingStartDate, getEffectiveMaxAdvanceBookingDays } from "@/lib/booking-window"
import { buildPublicRateLimitKey, checkPublicRateLimit } from "@/lib/public-request-security"
import { isMissingSpecialOfferTable, isSpecialOfferLinkToken } from "@/lib/special-offers"
import { loadSpecialOfferView } from "@/lib/special-offer-view"

export const dynamic = "force-dynamic"

const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" }
const NOT_FOUND = "This offer link isn't valid. Check the link or ask the studio."

// What the booking page needs on an offer link: this one offer, the locations that sell it, and (when
// the customer is signed in) whether they can use it. Nothing else about the studio's offers or switches.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string; token: string }> }
) {
  try {
    const { subdomain, token } = await params
    const limit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("special-offer-read", request),
      limit: 120,
      windowMs: 15 * 60_000,
    })
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      )
    }
    if (!isSpecialOfferLinkToken(token)) {
      return NextResponse.json({ error: NOT_FOUND }, { status: 404, headers: PRIVATE_NO_STORE })
    }
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    const view = await loadSpecialOfferView({
      subdomain,
      token,
      clientId: decoded?.clientId || null,
      clientStudioId: decoded?.studioId || null,
    })
    if (!view) return NextResponse.json({ error: NOT_FOUND }, { status: 404, headers: PRIVATE_NO_STORE })
    const { studio, offer, state, stateMessage, locations, viewer } = view

    const flow = parseStudioBookingFlowConfig(studio.appConfig?.bookingFlowConfig).normal
    return NextResponse.json(
      {
        offer: {
          id: offer.id,
          name: offer.name,
          description: offer.description,
          credits: offer.credits,
          validityDays: offer.validityDays,
          unlimited: Boolean(offer.unlimited),
          classTypeIds: offer.classTypeIds,
          // Bought without picking a class: the page goes from location straight to payment.
          creditsOnly: Boolean(offer.creditsOnly),
          sentToOnly: offer.audience === "RECIPIENTS",
          newClientsOnly: Boolean(offer.newClientsOnly),
          state,
          stateMessage,
        },
        studio: {
          name: studio.name,
          primaryColor: studio.primaryColor,
          logoUrl: studio.logoUrl,
          timezone: studio.timezone,
        },
        booking: {
          maxAdvanceBookingDays: getEffectiveMaxAdvanceBookingDays(studio.appConfig?.bookingFlowConfig),
          bookingStartDate: getBookingStartDate(studio.appConfig?.bookingFlowConfig),
          publicAvailabilityDisplay: flow.publicAvailabilityDisplay,
          lowAvailabilityThreshold: flow.lowAvailabilityThreshold,
        },
        locations,
        viewer,
      },
      { headers: PRIVATE_NO_STORE }
    )
  } catch (error) {
    if (isMissingSpecialOfferTable(error)) {
      return NextResponse.json({ error: NOT_FOUND }, { status: 404, headers: PRIVATE_NO_STORE })
    }
    console.error("Failed to load special offer:", error)
    return NextResponse.json({ error: "This offer could not be loaded. Please try again." }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"
import { getBookingStartDate, getEffectiveMaxAdvanceBookingDays } from "@/lib/booking-window"
import { buildPublicRateLimitKey, checkPublicRateLimit } from "@/lib/public-request-security"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import {
  SpecialOfferError,
  assertSpecialOfferOpen,
  countSpecialOfferUses,
  formatSpecialOfferPrice,
  isMissingSpecialOfferTable,
  isSpecialOfferLinkToken,
  parseSpecialOfferPrices,
  resolveStudioLocationCurrency,
  specialOfferRefusalForClient,
  type SpecialOfferRecord,
} from "@/lib/special-offers"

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
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        name: true,
        primaryColor: true,
        logoUrl: true,
        timezone: true,
        stripeCurrency: true,
        stripeAccounts: { select: { locationId: true, currency: true, disabledAt: true, status: true } },
        appConfig: { select: { bookingFlowConfig: true } },
        locations: {
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true, address: true, city: true, state: true, zipCode: true, timezone: true },
        },
      },
    })
    if (!studio || !(await isStudioFeatureOn(studio.id, "offers.offerLinks"))) {
      return NextResponse.json({ error: NOT_FOUND }, { status: 404, headers: PRIVATE_NO_STORE })
    }
    const offer = await db.specialOffer.findFirst({
      where: { linkToken: token, studioId: studio.id },
    }) as SpecialOfferRecord | null
    if (!offer) return NextResponse.json({ error: NOT_FOUND }, { status: 404, headers: PRIVATE_NO_STORE })

    const now = new Date()
    let state: "LIVE" | "SCHEDULED" | "ENDED" | "FULL" = "LIVE"
    let stateMessage: string | null = null
    try {
      assertSpecialOfferOpen(offer, { now, timeZone: studio.timezone || undefined })
    } catch (error) {
      if (!(error instanceof SpecialOfferError)) throw error
      state = error.code === "NOT_STARTED" ? "SCHEDULED" : "ENDED"
      stateMessage = error.message
    }
    if (state === "LIVE" && offer.maxRedemptions !== null) {
      const used = await countSpecialOfferUses(db, offer.id, now)
      if (used >= offer.maxRedemptions) {
        state = "FULL"
        stateMessage = "Sorry, this offer has been fully claimed."
      }
    }

    const priceByLocation = new Map(parseSpecialOfferPrices(offer.prices).map((price) => [price.locationId, price]))
    const locations = studio.locations
      .map((location) => {
        const price = priceByLocation.get(location.id)
        if (!price) return null
        // A price set in a currency the location no longer charges in can't be sold.
        if (resolveStudioLocationCurrency(studio, location) !== price.currency) return null
        return {
          id: location.id,
          name: location.name,
          address: [location.address, location.city].filter(Boolean).join(", "),
          timezone: location.timezone,
          price: { amountMinor: price.amountMinor, currency: price.currency, label: formatSpecialOfferPrice(price) },
        }
      })
      .filter((location): location is NonNullable<typeof location> => Boolean(location))

    let viewer: { signedIn: true; canUse: boolean; reason: string | null } | null = null
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (decoded && decoded.studioId === studio.id) {
      let reason: string | null = null
      const refusal = await specialOfferRefusalForClient(offer, decoded.clientId)
      if (refusal) {
        reason = refusal.message
      } else {
        const used = await countSpecialOfferUses(db, offer.id, now, decoded.clientId)
        if (used >= Math.max(1, offer.maxRedemptionsPerClient)) {
          reason = offer.maxRedemptionsPerClient > 1
            ? `You've already used this offer ${offer.maxRedemptionsPerClient} times, which is the limit.`
            : "You've already used this offer."
        }
      }
      viewer = { signedIn: true, canUse: reason === null, reason }
    }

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

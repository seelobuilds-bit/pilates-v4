import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { isMobileViewAsSession } from "@/lib/mobile-view-as"
import { buildPublicRateLimitKey, checkPublicRateLimit } from "@/lib/public-request-security"
import { appOfferAction, appOfferTerms, appOfferWhatYouGet, type AppOfferViewerRole } from "@/lib/special-offer-app-logic"
import { buildSpecialOfferBookingPath } from "@/lib/special-offer-flow"
import { loadSpecialOfferView } from "@/lib/special-offer-view"
import { isMissingSpecialOfferTable, isSpecialOfferLinkToken } from "@/lib/special-offers"
import { resolveStandardCreditClassTypes } from "@/lib/standard-credit-price"
import { getAppBaseUrl } from "@/lib/studio-links"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

// The phone apps' special offer screen (opened from a scanned offer QR code or an offer link).
// Reads only: the offer, where it's sold and for how much, and (with the app's login) whether this
// member can buy it. No sign-in needed to look. Buying goes through the booking page's own checkout
// (create-credit-purchase-intent with specialOfferToken, then confirm-credit-purchase), exactly as
// the offer link on the website, so the price, the hold on the offer, the credits and the emails
// are the website's. The same reader as the website's offer link (src/lib/special-offer-view.ts).

export const dynamic = "force-dynamic"

const NO_STORE = { "Cache-Control": "private, no-store" }
const NOT_FOUND = "This offer link isn't valid. Check the link or ask the studio."

async function viewerFromApp(request: NextRequest, subdomain: string) {
  if (!request.headers.get("authorization")) return null
  const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
  // A login for another studio, or an expired one, looks at the offer signed out.
  if (!auth.ok || auth.studio.subdomain !== subdomain) return null
  const decoded = auth.decoded
  const isMember = decoded.actorType === "CLIENT" && decoded.role === "CLIENT" && !isMobileViewAsSession(decoded)
  if (isMember) {
    return { role: "CLIENT" as AppOfferViewerRole, clientId: decoded.clientId || decoded.sub, studioId: auth.studio.id }
  }
  // Owners, instructors and "View as" sessions see what members see, without buying.
  return { role: (decoded.role === "OWNER" ? "OWNER" : "TEACHER") as AppOfferViewerRole, clientId: null, studioId: auth.studio.id }
}

/**
 * The class type sent with the purchase at each location. The checkout prices plain credits from
 * the location's standard class anyway and the offer replaces the price; it only has to be one of
 * the studio's ordinary (not event) classes, as on the booking page.
 */
async function purchaseClassTypes(studio: { id: string; appConfig: { bookingFlowConfig: unknown } | null }, locations: Array<{ id: string; name: string }>, offerClassTypeIds: string[]) {
  const [standard, classTypes] = await Promise.all([
    resolveStandardCreditClassTypes({ studioId: studio.id, bookingFlowConfig: studio.appConfig?.bookingFlowConfig, locations }),
    db.classType.findMany({
      where: { studioId: studio.id, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, bookingFlowConfig: true },
    }),
  ])
  const ordinary = classTypes.filter((classType) => !classEventSettingsFromConfig(classType.bookingFlowConfig).isEvent)
  const fallback = ordinary.find((classType) => offerClassTypeIds.includes(classType.id)) || ordinary[0] || null
  return new Map(locations.map((location) => [location.id, standard.get(location.id) || fallback?.id || null]))
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params
    const limit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("special-offer-app-read", request),
      limit: 120,
      windowMs: 15 * 60_000,
    })
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      )
    }
    const subdomain = (request.nextUrl.searchParams.get("studio") || "").trim().toLowerCase()
    if (!subdomain || !isSpecialOfferLinkToken(token)) {
      return NextResponse.json({ error: NOT_FOUND }, { status: 404, headers: NO_STORE })
    }

    const viewer = await viewerFromApp(request, subdomain)
    const view = await loadSpecialOfferView({
      subdomain,
      token,
      clientId: viewer?.clientId || null,
      clientStudioId: viewer?.studioId || null,
    })
    if (!view) return NextResponse.json({ error: NOT_FOUND }, { status: 404, headers: NO_STORE })
    const { studio, offer, state, stateMessage, locations } = view

    // The offer screen is part of the new member look: with the switch off the app keeps opening
    // the offer's web page, as before.
    const native = await isStudioFeatureOn(studio.id, "apps.memberNewLook").catch(() => false)
    const classTypeByLocation = await purchaseClassTypes(studio, locations, offer.classTypeIds)
    const sellable = locations.filter((location) => classTypeByLocation.get(location.id))
    const { action, message } = appOfferAction({
      state,
      stateMessage,
      locationCount: sellable.length,
      creditsOnly: Boolean(offer.creditsOnly),
      role: viewer?.role || null,
      memberReason: view.viewer?.reason || null,
    })
    const unlimited = Boolean(offer.unlimited)

    return NextResponse.json(
      {
        offer: {
          id: offer.id,
          token: offer.linkToken,
          name: offer.name,
          description: offer.description,
          // Offers have no photo of their own yet; the screen uses the studio's colour.
          imageUrl: null,
          credits: offer.credits,
          validityDays: offer.validityDays,
          unlimited,
          whatYouGet: appOfferWhatYouGet({ credits: offer.credits, validityDays: offer.validityDays, unlimited }),
          buyInApp: Boolean(offer.creditsOnly),
          newClientsOnly: Boolean(offer.newClientsOnly),
          sentToOnly: offer.audience === "RECIPIENTS",
          terms: appOfferTerms({
            studioName: studio.name,
            credits: offer.credits,
            validityDays: offer.validityDays,
            unlimited,
            creditsOnly: Boolean(offer.creditsOnly),
            newClientsOnly: Boolean(offer.newClientsOnly),
            sentToOnly: offer.audience === "RECIPIENTS",
            maxRedemptionsPerClient: offer.maxRedemptionsPerClient,
            endsAt: offer.endsAt,
            timeZone: studio.timezone,
          }),
          state,
          stateMessage,
        },
        studio: { name: studio.name, primaryColor: studio.primaryColor, logoUrl: studio.logoUrl },
        locations: sellable.map((location) => ({
          id: location.id,
          name: location.name,
          address: location.address,
          classTypeId: classTypeByLocation.get(location.id),
          price: {
            amountMinor: location.price.amountMinor,
            amount: toMajorCurrencyAmount(location.price.amountMinor, location.price.currency),
            currency: location.price.currency,
            label: location.price.label,
          },
        })),
        viewer: { signedIn: Boolean(viewer), role: viewer?.role || null, canBuy: action === "BUY", reason: view.viewer?.reason || null },
        native,
        action,
        message,
        webUrl: new URL(buildSpecialOfferBookingPath(studio.subdomain, offer.linkToken), getAppBaseUrl(request.nextUrl.origin)).toString(),
      },
      { headers: NO_STORE }
    )
  } catch (error) {
    if (isMissingSpecialOfferTable(error)) {
      return NextResponse.json({ error: NOT_FOUND }, { status: 404, headers: NO_STORE })
    }
    console.error("Failed to load special offer for the app:", error)
    return NextResponse.json({ error: "This offer could not be loaded. Please try again." }, { status: 500, headers: NO_STORE })
  }
}

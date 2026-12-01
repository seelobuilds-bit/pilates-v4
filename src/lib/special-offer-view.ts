import { db } from "./db"
import { isStudioFeatureOn } from "./studio-features/store"
import { specialOfferUseLimitReason, type SpecialOfferViewState } from "./special-offer-app-logic"
import {
  SpecialOfferError,
  assertSpecialOfferOpen,
  countSpecialOfferUses,
  formatSpecialOfferPrice,
  parseSpecialOfferPrices,
  resolveStudioLocationCurrency,
  specialOfferRefusalForClient,
  type SpecialOfferRecord,
} from "./special-offers"

// One special offer as a customer sees it: is it on, where is it sold and at what price, and (for a
// signed-in customer) can they use it. Read only. Shared by the booking page's offer link
// (api/booking/[subdomain]/offers/[token]) and the phone apps' offer screen (api/mobile/offers/[token]),
// so both show the same state, prices and reasons. Buying is never done here: both pay through the
// booking page's own checkout routes, which check every rule again.

export async function loadSpecialOfferView(input: {
  subdomain: string
  token: string
  /** The signed-in customer of this studio, or null. */
  clientId?: string | null
  /** Restricts the signed-in customer to this studio (their token's studio). */
  clientStudioId?: string | null
  now?: Date
}) {
  const studio = await db.studio.findUnique({
    where: { subdomain: input.subdomain },
    select: {
      id: true,
      name: true,
      subdomain: true,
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
  if (!studio || !(await isStudioFeatureOn(studio.id, "offers.offerLinks"))) return null
  const offer = (await db.specialOffer.findFirst({
    where: { linkToken: input.token, studioId: studio.id },
  })) as SpecialOfferRecord | null
  if (!offer) return null

  const now = input.now || new Date()
  let state: SpecialOfferViewState = "LIVE"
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
  if (input.clientId && input.clientStudioId === studio.id) {
    let reason: string | null = null
    const refusal = await specialOfferRefusalForClient(offer, input.clientId)
    if (refusal) {
      reason = refusal.message
    } else {
      const used = await countSpecialOfferUses(db, offer.id, now, input.clientId)
      reason = specialOfferUseLimitReason(offer.maxRedemptionsPerClient, used)
    }
    viewer = { signedIn: true, canUse: reason === null, reason }
  }

  return { studio, offer, state, stateMessage, locations, viewer }
}

export type SpecialOfferView = NonNullable<Awaited<ReturnType<typeof loadSpecialOfferView>>>

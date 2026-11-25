import { toMajorCurrencyAmount } from "./currency-minor-units"
import {
  parseStudioBookingFlowConfig,
  type BookingFlowLocationOverride,
  type BookingFlowPackOffer,
  type StudioBookingFlowConfig,
  type StudioNormalBookingFlow,
} from "./booking-flow-config"
import { classEventSettingsFromConfig } from "./class-event-settings"

// The parts of special offer links the booking page needs in the browser. special-offers.ts
// re-exports these; it also talks to the database, so the page can't import it.

export const SPECIAL_OFFER_PACK_ID_PREFIX = "special-offer:"

export type SpecialOfferPrice = { locationId: string; amountMinor: number; currency: string }

export type SpecialOfferFlowOffer = {
  id: string
  name: string
  description: string | null
  credits: number
  validityDays: number | null
  /** "Unlimited classes for validityDays days" (one class a day; credits holds that number). */
  unlimited?: boolean
  /** Bought without picking a class: the booking page goes straight to paying for it. */
  creditsOnly?: boolean
}

export function isSpecialOfferLinkToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value)
}

export function isSpecialOfferPackId(value: unknown) {
  return typeof value === "string" && value.startsWith(SPECIAL_OFFER_PACK_ID_PREFIX)
}

export function specialOfferPackId(offerId: string) {
  return `${SPECIAL_OFFER_PACK_ID_PREFIX}${offerId}`
}

export function buildSpecialOfferPath(subdomain: string, linkToken: string) {
  return `/${encodeURIComponent(subdomain)}/offer/${encodeURIComponent(linkToken)}`
}

/** The booking page an offer link opens. Other parameters from the link (sf_track, utm_*, location) are kept. */
export function buildSpecialOfferBookingPath(
  subdomain: string,
  linkToken: string,
  extra: Record<string, string | string[] | undefined> = {}
) {
  const query = new URLSearchParams()
  query.set("offer", linkToken)
  for (const [key, value] of Object.entries(extra)) {
    if (key === "offer" || value === undefined) continue
    for (const entry of Array.isArray(value) ? value : [value]) query.append(key, entry)
  }
  return `/${encodeURIComponent(subdomain)}/book?${query.toString()}`
}

export function buildSpecialOfferPackOffer(offer: SpecialOfferFlowOffer, price: SpecialOfferPrice): BookingFlowPackOffer {
  // An unlimited pass's days start with the first class, not the purchase, so its credits are
  // bought with no end date; the booking rules and the nightly expiry use daysFromFirstClass
  // (one-class-a-day-credits.ts).
  const startsWithFirstClass = Boolean(offer.unlimited && offer.validityDays)
  return {
    id: specialOfferPackId(offer.id),
    label: offer.name,
    description: offer.description || (offer.unlimited ? describeSpecialOfferTerms(offer) : ""),
    packSize: offer.credits,
    discountPercent: 0,
    autoRenewEnabled: false,
    fixedPrice: toMajorCurrencyAmount(price.amountMinor, price.currency),
    expiresAfterDays: startsWithFirstClass ? null : offer.validityDays ?? null,
    ...(startsWithFirstClass ? { daysFromFirstClass: offer.validityDays } : {}),
    termsLabel: offer.unlimited ? describeSpecialOfferTerms(offer) : null,
  }
}

/** The class's own booking flow reduced to the one offer, so every price helper downstream sees only it. */
export function applySpecialOfferToBookingFlow(
  flow: StudioNormalBookingFlow,
  packOffer: BookingFlowPackOffer
): StudioNormalBookingFlow {
  return {
    ...flow,
    enabledModes: ["pack"],
    defaultMode: "pack",
    defaultSelection: { mode: "pack", offerId: packOffer.id },
    packSizes: [packOffer.packSize],
    packDiscountPercentBySize: {},
    autoRenewPackEnabled: false,
    packOffers: [packOffer],
    introOffers: [],
    subscriptionOffers: [],
    locationOverrides: [],
  }
}

/**
 * The studio's booking settings as the booking page sees them on an offer link: at every location
 * that sells the offer, the only choice is the offer at that location's price, and "Buy credits
 * only" is off. The timetable, booking window and availability settings stay the studio's own.
 */
export function buildSpecialOfferBookingConfig(
  config: unknown,
  offer: SpecialOfferFlowOffer,
  prices: SpecialOfferPrice[]
): StudioBookingFlowConfig {
  const parsed = parseStudioBookingFlowConfig(config)
  if (prices.length === 0) {
    return { ...parsed, normal: { ...parsed.normal, buyCreditsOnlyEnabled: false } }
  }
  const locationOverrides: BookingFlowLocationOverride[] = prices.map((price) => {
    const packOffer = buildSpecialOfferPackOffer(offer, price)
    return {
      locationId: price.locationId,
      enabledModes: ["pack"],
      defaultMode: "pack",
      defaultSelection: { mode: "pack", offerId: packOffer.id },
      packOffers: [packOffer],
    }
  })
  return {
    ...parsed,
    normal: {
      ...applySpecialOfferToBookingFlow(parsed.normal, buildSpecialOfferPackOffer(offer, prices[0])),
      buyCreditsOnlyEnabled: false,
      locationOverrides,
    },
  }
}

export type SpecialOfferBookingView = SpecialOfferFlowOffer & {
  classTypeIds: string[]
  prices: SpecialOfferPrice[]
}

type OfferStudioShape = {
  locations: Array<{ id: string }>
  classTypes: Array<{ id: string; bookingFlowConfig?: unknown }>
  bookingFlowConfig?: StudioBookingFlowConfig
  bookingFeatures?: { chooseCredits: boolean; addPersonLater: boolean }
}

// Events are sold only at their own price, so an offer link never shows them. They are dropped
// before class-level settings (which hold the event tick) are stripped for the offer.
const isEventClassType = (classType: { bookingFlowConfig?: unknown } | null | undefined) =>
  classEventSettingsFromConfig(classType?.bookingFlowConfig).isEvent

/**
 * The booking page's studio data on an offer link: only the locations with a price, only the
 * offer's classes (all of them when it names none, never events), no class-level plans, and no
 * credit chooser or "add a person" at checkout.
 */
export function applySpecialOfferToStudioData<T extends OfferStudioShape>(data: T, view: SpecialOfferBookingView): T {
  const pricedLocationIds = new Set(view.prices.map((price) => price.locationId))
  const classTypeIds = new Set(view.classTypeIds)
  return {
    ...data,
    locations: data.locations.filter((location) => pricedLocationIds.has(location.id)),
    classTypes: data.classTypes
      .filter((classType) => !isEventClassType(classType))
      .filter((classType) => classTypeIds.size === 0 || classTypeIds.has(classType.id))
      .map((classType) => ({ ...classType, bookingFlowConfig: undefined })),
    bookingFlowConfig: buildSpecialOfferBookingConfig(data.bookingFlowConfig, view, view.prices),
    bookingFeatures: data.bookingFeatures
      ? { ...data.bookingFeatures, chooseCredits: false, addPersonLater: false }
      : data.bookingFeatures,
  }
}

type OfferSlotShape = {
  isFull?: boolean
  canJoinWaitlist?: boolean
  location: { id: string }
  classType: { id: string; bookingFlowConfig?: unknown }
}

/**
 * Classes shown on an offer link: at a location that sells it and of a class the offer covers (never
 * an event). Full classes stay on the timetable, shown as "Full" and not selectable: an offer can't
 * join a waitlist.
 */
export function filterSpecialOfferSlots<T extends OfferSlotShape>(slots: unknown, view: SpecialOfferBookingView): T[] {
  if (!Array.isArray(slots)) return []
  const pricedLocationIds = new Set(view.prices.map((price) => price.locationId))
  const classTypeIds = new Set(view.classTypeIds)
  return (slots as T[])
    .filter((slot) =>
      !isEventClassType(slot.classType) &&
      pricedLocationIds.has(slot.location?.id) &&
      (classTypeIds.size === 0 || classTypeIds.has(slot.classType?.id))
    )
    .map((slot) => ({
      ...slot,
      canJoinWaitlist: false,
      classType: { ...slot.classType, bookingFlowConfig: undefined },
    }))
}

/**
 * What the booking page sends to create-payment-intent for an offer: the offer as a one-place
 * class pack, and nothing that can't go with it (codes, credits, waitlist, an extra person).
 */
export function specialOfferPaymentFields(input: {
  token: string
  view: Pick<SpecialOfferBookingView, "id" | "credits">
  classSessionId: string
}) {
  return {
    specialOfferToken: input.token,
    bookingType: "pack" as const,
    offerId: specialOfferPackId(input.view.id),
    packSize: input.view.credits,
    autoRenew: false,
    quantity: 1,
    classSessionId: input.classSessionId,
    classSessionIds: [input.classSessionId],
    classSessionQuantities: [{ classSessionId: input.classSessionId, quantity: 1 }],
    useCredit: undefined,
    futureMembershipPlanId: null,
    waitlistClaimId: undefined,
    creditGrantId: undefined,
    addPerson: undefined,
    guestName: undefined,
    promotionCode: undefined,
    promotionAttemptId: undefined,
  }
}

/** Adds "come back to the offer" to a forgot/reset password link. */
export function withSpecialOfferReturnTo(url: string, subdomain: string, linkToken: string) {
  return `${url}${url.includes("?") ? "&" : "?"}returnTo=${encodeURIComponent(buildSpecialOfferPath(subdomain, linkToken))}`
}

/** "€60.00", or each location's price when they differ and no location is chosen yet. */
export function specialOfferPriceSummary(
  locations: Array<{ id: string; name: string; price: { label: string } }>,
  selectedLocationId?: string | null
) {
  const selected = selectedLocationId ? locations.find((location) => location.id === selectedLocationId) : null
  if (selected) return selected.price.label
  const labels = Array.from(new Set(locations.map((location) => location.price.label)))
  if (labels.length <= 1) return labels[0] || ""
  return locations.map((location) => `${location.price.label} at ${location.name}`).join(" or ")
}

/**
 * "4 classes to use within 35 days", or "Unlimited classes for 14 days from your first class (one
 * class a day)": an unlimited offer's credits pay for one place per class day, within the days that
 * start with the first booked class (one-class-a-day-credits.ts).
 */
export function describeSpecialOfferTerms(offer: Pick<SpecialOfferFlowOffer, "credits" | "validityDays" | "unlimited">) {
  if (offer.unlimited && offer.validityDays) {
    return `Unlimited classes for ${offer.validityDays} day${offer.validityDays === 1 ? "" : "s"} from your first class (one class a day)`
  }
  const classes = `${offer.credits} class${offer.credits === 1 ? "" : "es"}`
  return offer.validityDays ? `${classes} to use within ${offer.validityDays} days` : classes
}

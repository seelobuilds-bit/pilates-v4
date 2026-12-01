import type { MobileBookingCatalogEntry } from "@/src/types/mobile"

// The app's own special offer screen and scanned discount codes (December 2026). Plain rules only, so
// they can be tested on their own. Buying an offer is the Shop's own purchase (the booking page's
// create-credit-purchase-intent with the offer's link token, then confirm-credit-purchase).

export type SpecialOfferAction = "BUY" | "WEB" | "SIGN_IN" | "PREVIEW" | "UNAVAILABLE"

export type MobileSpecialOfferLocation = {
  id: string
  name: string
  address: string | null
  classTypeId: string | null
  price: { amountMinor: number; amount: number; currency: string; label: string }
}

export type MobileSpecialOfferResponse = {
  offer: {
    id: string
    token: string
    name: string
    description: string | null
    imageUrl: string | null
    credits: number
    validityDays: number | null
    unlimited: boolean
    whatYouGet: string
    buyInApp: boolean
    newClientsOnly: boolean
    sentToOnly: boolean
    terms: string[]
    state: string
    stateMessage: string | null
  }
  studio: { name: string; primaryColor: string | null; logoUrl: string | null }
  locations: MobileSpecialOfferLocation[]
  viewer: { signedIn: boolean; role: string | null; canBuy: boolean; reason: string | null } | null
  /** False while the studio's new member look is off: the app opens the offer's web page instead. */
  native?: boolean
  action: SpecialOfferAction | string
  message: string | null
  webUrl: string | null
}

export type MobilePromotionPreview = {
  promotionId: string
  code: string
  name?: string | null
  discountAmountMinor: number
  finalAmountMinor: number
}

const ACTIONS = new Set(["BUY", "WEB", "SIGN_IN", "PREVIEW", "UNAVAILABLE"])

/** Shown natively only when the website says the new look is on and knows the button. */
export function showsOfferNatively(response: MobileSpecialOfferResponse | null | undefined) {
  return !!response && response.native === true && ACTIONS.has(response.action)
}

/** Same rule as the website's offer link tokens. */
export function isOfferToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value)
}

/**
 * The offer at one location as a Shop purchase item: a one-off class pack at the offer's price. The
 * server ignores the price sent and charges its own price for the offer; it never renews or saves the card.
 */
export function offerPurchaseEntry(offer: MobileSpecialOfferResponse["offer"], location: MobileSpecialOfferLocation): MobileBookingCatalogEntry | null {
  if (!location.classTypeId) return null
  const packId = `special-offer:${offer.id}`
  return {
    id: `${packId}:${location.id}`,
    bookingOption: {
      id: packId, bookingType: "pack", offerId: packId, label: offer.name, description: offer.whatYouGet,
      price: location.price.amount, currency: location.price.currency, credits: offer.credits,
      recurring: false, autoRenewAvailable: false, isDefault: true, customerSavedMethodAvailable: false,
    },
    location: { id: location.id, name: location.name },
    classType: { id: location.classTypeId, name: offer.name, price: location.price.amount },
  }
}

/** "€5", or "€5 to £8" when locations charge different prices. */
export function offerPriceText(locations: MobileSpecialOfferLocation[], selectedId: string | null) {
  const selected = locations.find((location) => location.id === selectedId)
  if (selected) return selected.price.label
  const labels = Array.from(new Set(locations.map((location) => location.price.label)))
  if (labels.length <= 1) return labels[0] || ""
  const sorted = [...locations].sort((a, b) => a.price.amount - b.price.amount)
  return `${sorted[0].price.label} to ${sorted[sorted.length - 1].price.label}`
}

const ZERO_DECIMAL = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"])

export function minorUnits(amount: number, currency: string) {
  return Math.round(amount * (ZERO_DECIMAL.has(currency.toLowerCase()) ? 1 : 100))
}

export function fromMinorUnits(minor: number, currency: string) {
  return ZERO_DECIMAL.has(currency.toLowerCase()) ? minor : minor / 100
}

/** What "check this code" sends for a Shop purchase (never for gifts). Null when there is nothing to check. */
export function discountPreviewBody(code: string | null | undefined, entry: MobileBookingCatalogEntry) {
  const subtotalMinor = minorUnits(entry.bookingOption.price, entry.bookingOption.currency)
  if (!code || subtotalMinor <= 0) return null
  return {
    code,
    bookingType: entry.bookingOption.bookingType,
    locationId: entry.location.id,
    classTypeId: entry.classType.id,
    currency: entry.bookingOption.currency,
    subtotalMinor,
    checkout: "credits" as const,
  }
}

/** A fresh id each time a code is checked, as the booking page does. */
export function newDiscountAttemptId(random: () => number = Math.random) {
  return `app_code_${Date.now().toString(36)}_${Math.floor(random() * 1e12).toString(36)}`
}

/** An offer kept through sign-in is dropped after two hours (the person moved on). */
export const HELD_OFFER_LIFETIME_MS = 2 * 60 * 60 * 1000

export function heldOfferStillWanted(heldAt: number, now = Date.now()) {
  return Number.isFinite(heldAt) && now - heldAt >= 0 && now - heldAt < HELD_OFFER_LIFETIME_MS
}

/** The SecureStore-safe key for one purchase attempt (keys can't hold colons or slashes). */
export function purchaseAttemptKey(userId: string, entryId: string) {
  return "credit." + Array.from(userId + ":" + entryId).map((char) => char.charCodeAt(0).toString(16).padStart(4, "0")).join("")
}

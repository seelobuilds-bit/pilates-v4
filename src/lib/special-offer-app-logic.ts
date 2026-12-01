import { describeSpecialOfferTerms, specialOfferPackId } from "./special-offer-flow"

// The phone apps' special offer screen (December 2026): what the screen says and which button it
// shows. No database and no payment here, so the rules can be tested on their own. The apps pay for
// an offer only through the booking page's own checkout (create-credit-purchase-intent with the
// offer's link token, then confirm-credit-purchase), which checks every rule below again.

export type SpecialOfferViewState = "LIVE" | "SCHEDULED" | "ENDED" | "FULL"

/** The roles a phone app signs in with. */
export type AppOfferViewerRole = "CLIENT" | "OWNER" | "TEACHER"

/**
 * What the offer screen offers:
 * - BUY: pay in the app (an offer bought without picking a class).
 * - WEB: the offer is used by booking a first class, which the booking page does (in the app's browser).
 * - SIGN_IN: show the offer, then sign in or create an account, then come back to it.
 * - PREVIEW: staff see what members see, without a Buy button.
 * - UNAVAILABLE: ended, not started, fully claimed, not for this member, or not on sale anywhere.
 */
export type AppOfferAction = "BUY" | "WEB" | "SIGN_IN" | "PREVIEW" | "UNAVAILABLE"

/** "You've already used this offer." once a member has reached the offer's limit, else null. */
export function specialOfferUseLimitReason(maxRedemptionsPerClient: number, used: number) {
  const limit = Math.max(1, maxRedemptionsPerClient)
  if (used < limit) return null
  return limit > 1 ? `You've already used this offer ${limit} times, which is the limit.` : "You've already used this offer."
}

export const APP_OFFER_NOT_ON_SALE = "This offer isn't on sale at the moment. Please ask the studio."
export const APP_OFFER_STAFF_PREVIEW = "This is what members see. Members buy it here in the app."

export function appOfferAction(input: {
  state: SpecialOfferViewState
  stateMessage: string | null
  locationCount: number
  creditsOnly: boolean
  role: AppOfferViewerRole | null
  /** For a signed-in member: why they can't use it, or null. */
  memberReason: string | null
}): { action: AppOfferAction; message: string | null } {
  if (input.role === "OWNER" || input.role === "TEACHER") return { action: "PREVIEW", message: APP_OFFER_STAFF_PREVIEW }
  if (input.state !== "LIVE") return { action: "UNAVAILABLE", message: input.stateMessage || "This offer isn't available." }
  if (input.locationCount === 0) return { action: "UNAVAILABLE", message: APP_OFFER_NOT_ON_SALE }
  if (input.role !== "CLIENT") return { action: "SIGN_IN", message: null }
  if (input.memberReason) return { action: "UNAVAILABLE", message: input.memberReason }
  if (!input.creditsOnly) return { action: "WEB", message: "You pick your first class on the next page, then pay." }
  return { action: "BUY", message: null }
}

function formatEndDate(date: Date, timeZone: string | null | undefined) {
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }
  try {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: timeZone || "Europe/Dublin" }).format(date)
  } catch {
    return new Intl.DateTimeFormat("en-GB", options).format(date)
  }
}

/** The plain-words lines under "Good to know" on the offer screen. */
export function appOfferTerms(input: {
  studioName: string
  credits: number
  validityDays: number | null
  unlimited: boolean
  creditsOnly: boolean
  newClientsOnly: boolean
  sentToOnly: boolean
  maxRedemptionsPerClient: number
  endsAt: Date | null
  timeZone?: string | null
}) {
  const lines: string[] = []
  if (input.newClientsOnly) lines.push(`For new customers only: anyone who hasn't booked with ${input.studioName} before.`)
  if (input.sentToOnly) lines.push("Only for the customers the studio sent it to.")
  if (input.unlimited) {
    lines.push("Your days start with your first class. One class a day.")
  } else if (input.validityDays) {
    lines.push(`Use your classes within ${input.validityDays} day${input.validityDays === 1 ? "" : "s"} of buying.`)
  }
  lines.push(
    input.creditsOnly
      ? "You pay once and book your classes in the app afterwards. Nothing renews."
      : "You pay once when you book your first class. Nothing renews."
  )
  const limit = Math.max(1, input.maxRedemptionsPerClient)
  lines.push(limit > 1 ? `Each person can use it up to ${limit} times.` : "One per person.")
  if (input.endsAt) lines.push(`Offer ends on ${formatEndDate(input.endsAt, input.timeZone)}.`)
  return lines
}

/** "4 classes to use within 35 days" or "Unlimited classes for 14 days from your first class (one class a day)". */
export function appOfferWhatYouGet(offer: { credits: number; validityDays: number | null; unlimited: boolean }) {
  return describeSpecialOfferTerms(offer)
}

/**
 * The in-app purchase the offer screen sends: the booking page's own "buy without picking a class"
 * checkout, as a one-off class pack at the offer's price, with the link token so the server sells
 * only this offer. Never renews, never a gift, no discount code, card not saved.
 */
export function appOfferPurchaseFields(input: {
  token: string
  offerId: string
  credits: number
  locationId: string
  classTypeId: string
  currency: string
}) {
  return {
    specialOfferToken: input.token,
    locationId: input.locationId,
    classTypeId: input.classTypeId,
    bookingType: "pack" as const,
    offerId: specialOfferPackId(input.offerId),
    packSize: input.credits,
    autoRenew: false,
    purchaseFor: "self" as const,
    currency: input.currency,
  }
}

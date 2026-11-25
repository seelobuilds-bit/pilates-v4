import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "./db"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "./currency-minor-units"
import { inferLocationCurrency } from "./location-currency"
import type { StudioNormalBookingFlow } from "./booking-flow-config"
import { evaluateStoredSegment } from "./segments"
import { formatCurrency } from "./utils"
import { isStudioFeatureOn } from "./studio-features/store"
import { cancelStripePaymentIntent, type StripeCardPayment } from "./promotions"
import { passTermsForOffer } from "./one-class-a-day-credits"
import {
  SPECIAL_OFFER_PACK_ID_PREFIX,
  applySpecialOfferToBookingFlow,
  buildSpecialOfferPackOffer,
  buildSpecialOfferPath,
  isSpecialOfferLinkToken,
  isSpecialOfferPackId,
  type SpecialOfferPrice,
} from "./special-offer-flow"

export {
  SPECIAL_OFFER_PACK_ID_PREFIX,
  applySpecialOfferToBookingFlow,
  buildSpecialOfferPackOffer,
  buildSpecialOfferPath,
  isSpecialOfferLinkToken,
  isSpecialOfferPackId,
  type SpecialOfferPrice,
}

// Special offer links: a studio's own offer (for example "4 classes for €60, valid 35 days") with its
// own link. Customers who open the link see only that offer, pick a location and a class, and pay.
// The purchase runs through the normal booking checkout as a class pack built from the offer, so the
// price is always the server's and credits are granted exactly once by the usual settlement.
// An offer marked creditsOnly skips the class: the customer picks a location and pays, through the
// normal "buy credits" checkout, and books with the credits later.

export const SPECIAL_OFFER_RESERVATION_MINUTES = 30
export const SPECIAL_OFFER_MAX_CREDITS = 100
export const SPECIAL_OFFER_MAX_VALIDITY_DAYS = 730
/**
 * An unlimited offer gives one class per day it lasts ("unlimited for 14 days" = 14 classes to use
 * within 14 days). It is an ordinary class pack underneath, so payments work as for any pack, and
 * since 25 Nov 2026 its credits pay for one place per class day (one-class-a-day-credits.ts): no
 * second class or friend's place on the same day.
 */
export const SPECIAL_OFFER_UNLIMITED_CLASSES_PER_DAY = 1
export const SPECIAL_OFFER_UNLIMITED_MAX_DAYS = Math.floor(SPECIAL_OFFER_MAX_CREDITS / SPECIAL_OFFER_UNLIMITED_CLASSES_PER_DAY)

/** The classes an "unlimited for N days" offer grants: one per day. */
export function unlimitedOfferCredits(validityDays: number) {
  return Math.min(SPECIAL_OFFER_MAX_CREDITS, Math.max(1, Math.floor(validityDays)) * SPECIAL_OFFER_UNLIMITED_CLASSES_PER_DAY)
}

export type SpecialOfferAudienceValue = "ANYONE" | "RECIPIENTS"
export type SpecialOfferState = "SCHEDULED" | "LIVE" | "ENDED"

export type SpecialOfferRecord = {
  id: string
  studioId: string
  name: string
  description: string | null
  linkToken: string
  credits: number
  validityDays: number | null
  /** "Unlimited classes for validityDays days" (credits = unlimitedOfferCredits). Missing before the column is added. */
  unlimited?: boolean
  classTypeIds: string[]
  prices: Prisma.JsonValue
  startsAt: Date | null
  endsAt: Date | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  audience: SpecialOfferAudienceValue
  segmentIds: string[]
  endedAt: Date | null
  /** Sold on its own, without picking a class (the credits are booked later). */
  creditsOnly?: boolean
  /** Only for customers with no earlier booking at the studio (the discount code rule). */
  newClientsOnly?: boolean
}

export class SpecialOfferError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400
  ) {
    super(message)
  }
}

export function specialOfferErrorResponse(error: unknown) {
  if (error instanceof SpecialOfferError) {
    return { error: error.message, code: error.code, status: error.status }
  }
  return null
}

// Prisma reports a missing table as P2021 (or 42P01 from raw SQL). Until
// prisma/sql/add_special_offers_and_free_voucher_option.sql is applied, offers read as "none".
export function isMissingSpecialOfferTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && (error.meta as { code?: string } | undefined)?.code === "42P01"
}

export function createSpecialOfferLinkToken() {
  return randomBytes(18).toString("base64url")
}

export function parseSpecialOfferPrices(value: unknown): SpecialOfferPrice[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const prices: SpecialOfferPrice[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue
    const record = entry as Record<string, unknown>
    const locationId = typeof record.locationId === "string" ? record.locationId.trim() : ""
    const amountMinor = Number(record.amountMinor)
    const currency = typeof record.currency === "string" ? normalizeCurrencyCode(record.currency) : ""
    if (!locationId || seen.has(locationId)) continue
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) continue
    if (!/^[a-z]{3}$/.test(currency)) continue
    seen.add(locationId)
    prices.push({ locationId, amountMinor, currency })
  }
  return prices
}

export function specialOfferPriceForLocation(offer: Pick<SpecialOfferRecord, "prices">, locationId: string) {
  return parseSpecialOfferPrices(offer.prices).find((price) => price.locationId === locationId) || null
}

export function formatSpecialOfferPrice(price: Pick<SpecialOfferPrice, "amountMinor" | "currency">) {
  return formatCurrency(toMajorCurrencyAmount(price.amountMinor, price.currency), price.currency, "en-IE")
}

export function specialOfferState(
  offer: Pick<SpecialOfferRecord, "startsAt" | "endsAt" | "endedAt">,
  now = new Date()
): SpecialOfferState {
  if (offer.endedAt && offer.endedAt <= now) return "ENDED"
  if (offer.endsAt && offer.endsAt <= now) return "ENDED"
  if (offer.startsAt && offer.startsAt > now) return "SCHEDULED"
  return "LIVE"
}

function formatOfferDate(date: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone }).format(date)
  } catch {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }).format(date)
  }
}

export function assertSpecialOfferOpen(
  offer: Pick<SpecialOfferRecord, "startsAt" | "endsAt" | "endedAt">,
  options: { now?: Date; timeZone?: string } = {}
) {
  const now = options.now || new Date()
  const timeZone = options.timeZone || "Europe/London"
  if (offer.endedAt && offer.endedAt <= now) {
    throw new SpecialOfferError("ENDED", "This offer has ended.", 410)
  }
  if (offer.endsAt && offer.endsAt <= now) {
    throw new SpecialOfferError("ENDED", `This offer ended on ${formatOfferDate(offer.endsAt, timeZone)}.`, 410)
  }
  if (offer.startsAt && offer.startsAt > now) {
    throw new SpecialOfferError("NOT_STARTED", `This offer starts on ${formatOfferDate(offer.startsAt, timeZone)}.`, 409)
  }
}

export const SPECIAL_OFFER_AUDIENCE_REFUSAL =
  "This offer was sent to selected customers, and your account isn't one of them. If you think it should be, please contact the studio."

/** Whether this client may use the offer: anyone for open offers; otherwise a recorded recipient or a member of a chosen group. */
export async function clientCanUseSpecialOffer(
  offer: Pick<SpecialOfferRecord, "id" | "studioId" | "audience" | "segmentIds">,
  clientId: string,
  client: Prisma.TransactionClient | typeof db = db
) {
  if (offer.audience === "ANYONE") return true
  if (!clientId) return false
  const recipient = await client.specialOfferRecipient.findUnique({
    where: { offerId_clientId: { offerId: offer.id, clientId } },
    select: { id: true },
  })
  if (recipient) return true
  if (offer.segmentIds.length === 0) return false
  const segments = await client.segment.findMany({
    where: { id: { in: offer.segmentIds }, studioId: offer.studioId },
    select: { studioId: true, rules: true },
  })
  for (const segment of segments) {
    // A non-empty clientIds list evaluates only this client, never the whole studio.
    const evaluated = await evaluateStoredSegment(segment, { clientIds: [clientId] })
    if (evaluated.clients.some((entry) => entry.id === clientId)) return true
  }
  return false
}

export const SPECIAL_OFFER_NEW_CLIENTS_REFUSAL =
  "This offer is for new customers only, and this account has booked with the studio before. If you think that's wrong, please contact the studio."

/**
 * "New customers only": the client has never had a booking at this studio that wasn't cancelled.
 * The same rule as a discount code's "New clients only" (see assertPromotionUsageAvailable).
 */
export async function clientIsNewForSpecialOffer(
  offer: Pick<SpecialOfferRecord, "studioId" | "newClientsOnly">,
  clientId: string,
  client: Prisma.TransactionClient | typeof db = db
) {
  if (!offer.newClientsOnly) return true
  if (!clientId) return false
  const earlier = await client.booking.findFirst({
    where: { studioId: offer.studioId, clientId, status: { not: "CANCELLED" } },
    select: { id: true },
  })
  return !earlier
}

/** Who may use the offer (audience, then new customers only), as a refusal or null. */
export async function specialOfferRefusalForClient(
  offer: Pick<SpecialOfferRecord, "id" | "studioId" | "audience" | "segmentIds" | "newClientsOnly">,
  clientId: string,
  client: Prisma.TransactionClient | typeof db = db
): Promise<SpecialOfferError | null> {
  if (!(await clientCanUseSpecialOffer(offer, clientId, client))) {
    return new SpecialOfferError("NOT_A_RECIPIENT", SPECIAL_OFFER_AUDIENCE_REFUSAL, 403)
  }
  if (!(await clientIsNewForSpecialOffer(offer, clientId, client))) {
    return new SpecialOfferError("NEW_CLIENTS_ONLY", SPECIAL_OFFER_NEW_CLIENTS_REFUSAL, 403)
  }
  return null
}

export function resolveStudioLocationCurrency(
  studio: {
    stripeCurrency: string | null
    stripeAccounts?: Array<{ locationId: string | null; currency: string; disabledAt?: Date | null; status?: string | null }>
  },
  location: { id: string; name?: string | null; city?: string | null; state?: string | null; zipCode?: string | null; timezone?: string | null }
) {
  const accountCurrency = (studio.stripeAccounts || []).find(
    (account) =>
      account.locationId === location.id &&
      !account.disabledAt &&
      account.status !== "DISABLED"
  )?.currency
  return normalizeCurrencyCode(accountCurrency || inferLocationCurrency(location, studio.stripeCurrency || "usd"))
}

/**
 * Everything the checkout needs to sell the offer for this class, or a plain reason why not.
 * Reads only; the use itself is reserved by reserveSpecialOfferForCheckout.
 */
export async function prepareSpecialOfferCheckout(input: {
  studioId: string
  linkToken: unknown
  clientId: string
  locationId: string
  locationName: string
  classTypeId: string
  currency: string
  timeZone?: string
  now?: Date
}) {
  if (!isSpecialOfferLinkToken(input.linkToken)) {
    throw new SpecialOfferError("NOT_FOUND", "This offer link isn't valid. Check the link or ask the studio.", 404)
  }
  const offer = await db.specialOffer.findFirst({
    where: { linkToken: input.linkToken, studioId: input.studioId },
  }) as SpecialOfferRecord | null
  if (!offer) {
    throw new SpecialOfferError("NOT_FOUND", "This offer link isn't valid. Check the link or ask the studio.", 404)
  }
  assertSpecialOfferOpen(offer, { now: input.now, timeZone: input.timeZone })
  const price = specialOfferPriceForLocation(offer, input.locationId)
  if (!price) {
    throw new SpecialOfferError("LOCATION_NOT_OFFERED", `This offer isn't available at ${input.locationName}.`)
  }
  if (normalizeCurrencyCode(price.currency) !== normalizeCurrencyCode(input.currency)) {
    throw new SpecialOfferError(
      "PRICE_CURRENCY_MISMATCH",
      `The studio needs to update this offer's price for ${input.locationName} before it can be bought.`,
      409
    )
  }
  if (offer.creditsOnly) {
    throw new SpecialOfferError("CREDITS_ONLY_OFFER", "This offer is bought without picking a class. Refresh the offer page and try again.", 409)
  }
  if (offer.classTypeIds.length > 0 && !offer.classTypeIds.includes(input.classTypeId)) {
    throw new SpecialOfferError("CLASS_NOT_OFFERED", "This offer can't be used for that class. Please choose another class.")
  }
  const refusal = await specialOfferRefusalForClient(offer, input.clientId)
  if (refusal) throw refusal
  return { offer, price, packOffer: buildSpecialOfferPackOffer(offer, price) }
}

// ---------------------------------------------------------------------------
// Booking checkout (create-payment-intent): the offer page sends the link token with the class.

export type SpecialOfferBookingCheckout = Awaited<ReturnType<typeof prepareSpecialOfferCheckout>>

export function readSpecialOfferCheckoutToken(body: unknown) {
  const value = body && typeof body === "object" ? (body as Record<string, unknown>).specialOfferToken : undefined
  return typeof value === "string" && value.trim() ? value.trim() : null
}

export async function prepareSpecialOfferBookingCheckout(input: {
  token: string
  studio: { id: string; timezone?: string | null }
  signedInClientId: string | null | undefined
  classSession: { classType: { id: string }; location: { id: string; name: string; timezone?: string | null } }
  currency: string
  totalBookedSeats: number
  hasWaitlistClaim: boolean
  hasPromotionCode: boolean
}) {
  if (!(await isStudioFeatureOn(input.studio.id, "offers.offerLinks"))) {
    throw new SpecialOfferError("NOT_FOUND", "This offer link isn't valid. Check the link or ask the studio.", 404)
  }
  if (!input.signedInClientId) {
    throw new SpecialOfferError("SIGN_IN_REQUIRED", "Please sign in to use this offer.", 401)
  }
  if (input.hasPromotionCode) {
    throw new SpecialOfferError("NO_CODES_WITH_OFFERS", "Discount codes can't be used with a special offer.")
  }
  if (input.totalBookedSeats !== 1 || input.hasWaitlistClaim) {
    throw new SpecialOfferError("ONE_PLACE_ONLY", "A special offer books one place in one class. Please choose a single class.")
  }
  return prepareSpecialOfferCheckout({
    studioId: input.studio.id,
    linkToken: input.token,
    clientId: input.signedInClientId,
    locationId: input.classSession.location.id,
    locationName: input.classSession.location.name,
    classTypeId: input.classSession.classType.id,
    currency: input.currency,
    timeZone: input.classSession.location.timezone || input.studio.timezone || undefined,
  })
}

// ---------------------------------------------------------------------------
// Credits checkout (create-credit-purchase-intent): an offer bought without picking a class.

/**
 * Everything the credits checkout needs to sell a "buy without picking a class" offer at this
 * location, or a plain reason why not. Reads only. The currency is checked by the caller once it
 * knows the location's charging currency.
 */
export async function prepareSpecialOfferCreditsCheckout(input: {
  token: string
  studio: { id: string; timezone?: string | null }
  signedInClientId: string
  location: { id: string; name: string; timezone?: string | null }
  hasPromotionCode: boolean
  isGift: boolean
  now?: Date
}) {
  const notFound = new SpecialOfferError("NOT_FOUND", "This offer link isn't valid. Check the link or ask the studio.", 404)
  if (!(await isStudioFeatureOn(input.studio.id, "offers.offerLinks"))) throw notFound
  if (!isSpecialOfferLinkToken(input.token)) throw notFound
  if (input.hasPromotionCode) {
    throw new SpecialOfferError("NO_CODES_WITH_OFFERS", "Discount codes can't be used with a special offer.")
  }
  if (input.isGift) {
    throw new SpecialOfferError("NO_GIFTS_WITH_OFFERS", "A special offer can't be bought as a gift.")
  }
  const offer = await db.specialOffer.findFirst({
    where: { linkToken: input.token, studioId: input.studio.id },
  }) as SpecialOfferRecord | null
  if (!offer) throw notFound
  if (!offer.creditsOnly) {
    throw new SpecialOfferError("CLASS_REQUIRED", "This offer is used by booking a class. Refresh the offer page and pick your first class.", 409)
  }
  assertSpecialOfferOpen(offer, { now: input.now, timeZone: input.location.timezone || input.studio.timezone || undefined })
  const price = specialOfferPriceForLocation(offer, input.location.id)
  if (!price) {
    throw new SpecialOfferError("LOCATION_NOT_OFFERED", `This offer isn't available at ${input.location.name}.`)
  }
  const refusal = await specialOfferRefusalForClient(offer, input.signedInClientId)
  if (refusal) throw refusal
  return { offer, price, packOffer: buildSpecialOfferPackOffer(offer, price) }
}

export type SpecialOfferCreditsCheckout = Awaited<ReturnType<typeof prepareSpecialOfferCreditsCheckout>>

/** The location charges in another currency than the offer's price for it. */
export function assertSpecialOfferCreditsCurrency(checkout: SpecialOfferCreditsCheckout, currency: string, locationName: string) {
  if (normalizeCurrencyCode(checkout.price.currency) !== normalizeCurrencyCode(currency)) {
    throw new SpecialOfferError(
      "PRICE_CURRENCY_MISMATCH",
      `The studio needs to update this offer's price for ${locationName} before it can be bought.`,
      409
    )
  }
}

/** Holds one use of the offer for this credits checkout (30 minutes), after closing the customer's other unpaid ones. */
export async function reserveSpecialOfferForCreditsCheckout(
  checkout: SpecialOfferCreditsCheckout,
  input: { studioId: string; clientId: string; purchaseAttemptId: string; amountMinor: number; currency: string; locationId: string }
) {
  if (
    input.amountMinor !== checkout.price.amountMinor ||
    normalizeCurrencyCode(input.currency) !== normalizeCurrencyCode(checkout.price.currency)
  ) {
    throw new SpecialOfferError("PRICE_CHANGED", "The offer price changed. Refresh the offer page and try again.", 409)
  }
  const reservationKey = `special-offer:${input.studioId}:${input.clientId}:${input.purchaseAttemptId}`
  await releaseClientOpenCheckoutsForSpecialOffer({ offer: checkout.offer, clientId: input.clientId, reservationKey })
  return reserveSpecialOfferForCheckout({
    offerId: checkout.offer.id,
    studioId: input.studioId,
    clientId: input.clientId,
    reservationKey,
    amountMinor: input.amountMinor,
    currency: input.currency,
    locationId: input.locationId,
    credits: checkout.offer.credits,
    metadata: { checkout: "credits" },
  })
}

export function applySpecialOfferCheckoutToFlow(
  flow: StudioNormalBookingFlow,
  checkout: SpecialOfferBookingCheckout | null
) {
  return checkout ? applySpecialOfferToBookingFlow(flow, checkout.packOffer) : flow
}

export async function reserveSpecialOfferForBookingCheckout(
  checkout: SpecialOfferBookingCheckout,
  input: {
    studioId: string
    clientId: string
    paymentAttemptId: string | null
    amountMinor: number
    currency: string
    locationId: string
    classSessionIds: string[]
  }
) {
  if (!input.paymentAttemptId) {
    throw new SpecialOfferError("INVALID_RESERVATION", "Refresh the offer page and try again.")
  }
  if (
    input.amountMinor !== checkout.price.amountMinor ||
    normalizeCurrencyCode(input.currency) !== normalizeCurrencyCode(checkout.price.currency)
  ) {
    throw new SpecialOfferError("PRICE_CHANGED", "The offer price changed. Refresh the offer page and try again.", 409)
  }
  const reservationKey = `special-offer:${input.studioId}:${input.clientId}:${input.paymentAttemptId}`
  // Going Back, refreshing or picking another class leaves the last checkout open; close it first.
  await releaseClientOpenCheckoutsForSpecialOffer({ offer: checkout.offer, clientId: input.clientId, reservationKey })
  return reserveSpecialOfferForCheckout({
    offerId: checkout.offer.id,
    studioId: input.studioId,
    clientId: input.clientId,
    reservationKey,
    amountMinor: input.amountMinor,
    currency: input.currency,
    locationId: input.locationId,
    credits: checkout.offer.credits,
    metadata: { checkout: "booking", classSessionIds: input.classSessionIds },
  })
}

const activeUseWhere = (now: Date) => ({
  OR: [
    { status: "REDEEMED" as const },
    { status: "RESERVED" as const, reservationExpiresAt: { gt: now } },
  ],
})

export async function countSpecialOfferUses(
  tx: Prisma.TransactionClient | typeof db,
  offerId: string,
  now = new Date(),
  clientId?: string
) {
  return tx.specialOfferRedemption.count({
    where: { offerId, ...(clientId ? { clientId } : {}), ...activeUseWhere(now) },
  })
}

export function assertSpecialOfferUsageAvailable(
  offer: Pick<SpecialOfferRecord, "maxRedemptions" | "maxRedemptionsPerClient">,
  usage: { total: number; client: number }
) {
  if (offer.maxRedemptions !== null && usage.total >= offer.maxRedemptions) {
    throw new SpecialOfferError("LIMIT_REACHED", "Sorry, this offer has been fully claimed.", 409)
  }
  if (usage.client >= Math.max(1, offer.maxRedemptionsPerClient)) {
    throw new SpecialOfferError(
      "CLIENT_LIMIT_REACHED",
      offer.maxRedemptionsPerClient > 1
        ? `You've already used this offer ${offer.maxRedemptionsPerClient} times, which is the limit.`
        : "You've already used this offer.",
      409
    )
  }
}

/**
 * Holds one use of the offer for this checkout attempt. The offer row is locked so two people can
 * never both take the last use. Any older unpaid hold by the same customer is let go first, so going
 * back and choosing another class never counts as a second use.
 */
export async function reserveSpecialOfferForCheckout(input: {
  offerId: string
  studioId: string
  clientId: string
  reservationKey: string
  amountMinor: number
  currency: string
  locationId: string
  credits: number
  metadata?: Prisma.InputJsonValue
  now?: Date
}) {
  if (!/^[A-Za-z0-9:_-]{8,180}$/.test(input.reservationKey)) {
    throw new SpecialOfferError("INVALID_RESERVATION", "Refresh the offer page and try again.")
  }
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "SpecialOffer" WHERE id = ${input.offerId} FOR UPDATE`)
    const offer = await tx.specialOffer.findFirst({
      where: { id: input.offerId, studioId: input.studioId },
    }) as SpecialOfferRecord | null
    if (!offer) throw new SpecialOfferError("NOT_FOUND", "This offer link isn't valid. Check the link or ask the studio.", 404)
    const now = input.now || new Date()
    const currency = normalizeCurrencyCode(input.currency)

    const existing = await tx.specialOfferRedemption.findUnique({ where: { reservationKey: input.reservationKey } })
    if (existing) {
      if (
        existing.offerId !== offer.id ||
        existing.clientId !== input.clientId ||
        existing.status !== "RESERVED" ||
        existing.reservationExpiresAt <= now ||
        existing.amountMinor !== input.amountMinor ||
        normalizeCurrencyCode(existing.currency) !== currency ||
        existing.locationId !== input.locationId
      ) {
        throw new SpecialOfferError("RESERVATION_CONFLICT", "Your checkout changed. Refresh the offer page and try again.", 409)
      }
      return { redemptionId: existing.id, reused: true }
    }

    assertSpecialOfferOpen(offer, { now })
    await tx.specialOfferRedemption.updateMany({
      where: { offerId: offer.id, status: "RESERVED", reservationExpiresAt: { lte: now } },
      data: { status: "EXPIRED", releasedAt: now },
    })
    // Only holds that can no longer be paid are let go: never started a payment, or the payment
    // was abandoned or failed. A hold tied to a payment that may still go through keeps counting
    // until it is paid or runs out, so a second tab can't buy the offer twice.
    await tx.specialOfferRedemption.updateMany({
      where: {
        offerId: offer.id,
        clientId: input.clientId,
        status: "RESERVED",
        OR: [{ paymentId: null }, { payment: { is: { status: "FAILED" } } }],
      },
      data: { status: "RELEASED", releasedAt: now },
    })
    const [total, clientUses, clientRedeemed] = await Promise.all([
      countSpecialOfferUses(tx, offer.id, now),
      countSpecialOfferUses(tx, offer.id, now, input.clientId),
      tx.specialOfferRedemption.count({ where: { offerId: offer.id, clientId: input.clientId, status: "REDEEMED" } }),
    ])
    if (clientUses >= Math.max(1, offer.maxRedemptionsPerClient) && clientRedeemed < clientUses) {
      throw new SpecialOfferError(
        "CHECKOUT_IN_PROGRESS",
        "You've already started paying for this offer. Finish that payment, or try again in 30 minutes.",
        409
      )
    }
    assertSpecialOfferUsageAvailable(offer, { total, client: clientUses })

    const redemption = await tx.specialOfferRedemption.create({
      data: {
        offerId: offer.id,
        studioId: input.studioId,
        clientId: input.clientId,
        reservationKey: input.reservationKey,
        nameSnapshot: offer.name,
        credits: input.credits,
        amountMinor: input.amountMinor,
        currency,
        locationId: input.locationId,
        reservationExpiresAt: new Date(now.getTime() + SPECIAL_OFFER_RESERVATION_MINUTES * 60_000),
        // The terms as sold, read from the locked offer: an unlimited pass keeps its rules
        // (one-class-a-day-credits.ts) even if the offer is edited after it is bought.
        metadata: {
          ...(input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata) ? input.metadata : {}),
          passTerms: passTermsForOffer(offer),
        },
      },
    })
    return { redemptionId: redemption.id, reused: false }
  }, { maxWait: 10_000, timeout: 30_000 })
}

export async function attachSpecialOfferRedemptionToPayment(
  tx: Prisma.TransactionClient | typeof db,
  input: { redemptionId: string; paymentId: string; studioId: string; clientId: string }
) {
  const attached = await tx.specialOfferRedemption.updateMany({
    where: {
      id: input.redemptionId,
      studioId: input.studioId,
      clientId: input.clientId,
      status: "RESERVED",
      OR: [{ paymentId: null }, { paymentId: input.paymentId }],
    },
    data: { paymentId: input.paymentId },
  })
  if (attached.count !== 1) {
    throw new SpecialOfferError("RESERVATION_CONFLICT", "Your offer hold ran out. Refresh the offer page and try again.", 409)
  }
}

/** Lets go of a hold that never reached a payment (the checkout failed before payment was created). */
export async function releaseSpecialOfferReservation(redemptionId: string | null | undefined) {
  if (!redemptionId) return
  await db.specialOfferRedemption.updateMany({
    where: { id: redemptionId, status: "RESERVED", paymentId: null },
    data: { status: "RELEASED", releasedAt: new Date() },
  })
}

// stale: the hold ran out but its checkout can still be paid. It no longer counts towards the
// offer's limits, so paying it later could go over them: it is always closed when the same
// customer starts a new checkout for the offer.
type OfferOpenCheckoutHold =
  | { redemptionId: string; operationId: string; stale: boolean }
  | { redemptionId: string; paymentId: string; stale: boolean }

/** The client's own unpaid checkouts still holding this offer (not counting the one being started). */
async function findClientOpenOfferCheckoutHolds(input: {
  offerId: string
  clientId: string
  now: Date
  exceptReservationKey: string
}): Promise<OfferOpenCheckoutHold[]> {
  const holds = await db.specialOfferRedemption.findMany({
    where: {
      offerId: input.offerId,
      clientId: input.clientId,
      status: { in: ["RESERVED", "EXPIRED"] },
      paymentId: { not: null },
      reservationKey: { not: input.exceptReservationKey },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, paymentId: true, status: true, reservationExpiresAt: true },
  })
  if (holds.length === 0) return []
  const paymentIds = holds.map((hold) => hold.paymentId as string)
  const [operations, payments] = await Promise.all([
    db.paymentOperation.findMany({
      where: { type: "CREATE_PAYMENT", paymentId: { in: paymentIds } },
      select: { id: true, paymentId: true, status: true },
    }),
    db.payment.findMany({
      where: { id: { in: paymentIds } },
      select: { id: true, status: true, stripePaymentIntentId: true },
    }),
  ])
  const operationByPaymentId = new Map(operations.map((operation) => [operation.paymentId, operation]))
  const paymentById = new Map(payments.map((payment) => [payment.id, payment]))
  return holds.flatMap((hold): OfferOpenCheckoutHold[] => {
    const paymentId = hold.paymentId as string
    const stale = hold.status === "EXPIRED" || hold.reservationExpiresAt <= input.now
    const operation = operationByPaymentId.get(paymentId)
    if (operation) {
      return operation.status === "REQUIRES_ACTION" ? [{ redemptionId: hold.id, operationId: operation.id, stale }] : []
    }
    // The older direct Stripe card form: a declined card leaves the PaymentIntent open, so FAILED
    // is still unfinished here and is cancelled with Stripe first.
    const payment = paymentById.get(paymentId)
    return payment?.stripePaymentIntentId && (payment.status === "PENDING" || payment.status === "FAILED")
      ? [{ redemptionId: hold.id, paymentId, stale }]
      : []
  })
}

/**
 * Before a client starts a new checkout for an offer, close their own unfinished ones for it (the
 * customer went Back, refreshed, or picked another class), so the old hold doesn't block them with
 * "You've already started paying" for 30 minutes. Mirrors releaseClientOpenCheckoutsForPromotion:
 * a Stripe card payment is only let go once Stripe confirms it is cancelled; a provider checkout is
 * abandoned. Only as many as needed to make room are closed, oldest first.
 */
export async function releaseClientOpenCheckoutsForSpecialOffer(
  input: {
    offer: Pick<SpecialOfferRecord, "id" | "maxRedemptions" | "maxRedemptionsPerClient">
    clientId: string
    reservationKey: string
  },
  // Tests replace the outside calls; the app always uses the real ones.
  options: {
    cancelStripePaymentIntent?: (payment: StripeCardPayment) => Promise<string | null>
    abandonProviderCheckout?: (operationId: string) => Promise<unknown>
  } = {}
) {
  const now = new Date()
  const holds = await findClientOpenOfferCheckoutHolds({
    offerId: input.offer.id,
    clientId: input.clientId,
    now,
    exceptReservationKey: input.reservationKey,
  })
  if (holds.length === 0) return
  const liveHolds = holds.filter((hold) => !hold.stale)
  const staleHolds = holds.filter((hold) => hold.stale)
  const [total, clientUses] = liveHolds.length
    ? await Promise.all([
        countSpecialOfferUses(db, input.offer.id, now),
        countSpecialOfferUses(db, input.offer.id, now, input.clientId),
      ])
    : [0, 0]
  const needed = Math.max(
    clientUses - Math.max(1, input.offer.maxRedemptionsPerClient) + 1,
    input.offer.maxRedemptions === null ? 0 : total - input.offer.maxRedemptions + 1,
    0
  )
  const toClose = [...staleHolds, ...liveHolds.slice(0, needed)]
  if (toClose.length === 0) return
  const abandonProviderCheckout =
    options.abandonProviderCheckout ??
    (async (operationId: string) => {
      const { abandonProviderCheckoutOperation } = await import("./payments/payment-operation-service")
      return abandonProviderCheckoutOperation({ operationId })
    })
  for (const hold of toClose) {
    // Tidying an old checkout must never stop the new one: if it can't be closed, its hold stays
    // and the offer's limits decide as before.
    try {
      if ("operationId" in hold) {
        await abandonProviderCheckout(hold.operationId)
        await db.specialOfferRedemption.updateMany({
          where: { id: hold.redemptionId, status: "RESERVED", payment: { is: { status: "FAILED" } } },
          data: { status: "RELEASED", releasedAt: new Date() },
        })
      } else {
        await closeOfferStripeCardCheckout(hold, options.cancelStripePaymentIntent ?? cancelStripePaymentIntent)
      }
    } catch (error) {
      console.error("Could not close an unfinished checkout holding a special offer:", error)
    }
  }
}

async function closeOfferStripeCardCheckout(
  hold: { redemptionId: string; paymentId: string },
  cancelIntent: (payment: StripeCardPayment) => Promise<string | null>
) {
  const payment = await db.payment.findUnique({
    where: { id: hold.paymentId },
    select: {
      id: true,
      status: true,
      stripePaymentIntentId: true,
      stripeProcessor: true,
      stripeConnectedAccountId: true,
      studio: { select: { stripeAccountId: true } },
    },
  })
  if (!payment?.stripePaymentIntentId || (payment.status !== "PENDING" && payment.status !== "FAILED")) return
  const intentStatus = await cancelIntent({ ...payment, stripePaymentIntentId: payment.stripePaymentIntentId })
  if (intentStatus !== "canceled") return
  const now = new Date()
  await db.$transaction([
    db.payment.updateMany({
      where: { id: payment.id, status: "PENDING" },
      data: { status: "FAILED", failureMessage: "The customer started a new checkout before paying this one." },
    }),
    db.specialOfferRedemption.updateMany({
      where: { id: hold.redemptionId, status: "RESERVED" },
      data: { status: "RELEASED", releasedAt: now },
    }),
  ])
}

/** A checkout that can no longer be paid gives its offer hold back straight away (not after 30 minutes). */
export async function releaseSpecialOfferHoldsForAbandonedPayment(
  tx: Prisma.TransactionClient,
  paymentId: string,
  now = new Date()
) {
  if (!(await specialOfferTablesReady(tx))) return
  await tx.specialOfferRedemption.updateMany({
    where: { paymentId, status: "RESERVED" },
    data: { status: "RELEASED", releasedAt: now },
  })
}

let specialOfferTablesKnownReady = false

// Settlement and refunds run for every payment, so they check the table exists before touching it:
// a missing table inside a transaction would abort the whole booking or refund.
async function specialOfferTablesReady(tx: Prisma.TransactionClient) {
  if (specialOfferTablesKnownReady) return true
  const rows = await tx.$queryRaw<Array<{ ready: boolean }>>(
    Prisma.sql`SELECT to_regclass('public."SpecialOfferRedemption"') IS NOT NULL AS ready`
  )
  specialOfferTablesKnownReady = rows[0]?.ready === true
  return specialOfferTablesKnownReady
}

/**
 * Called inside the settlement transaction before anything is written. A payment whose hold is still
 * live keeps its place. A hold that ran out or was let go only counts if the offer still has room
 * (total and per customer); otherwise the payment is refunded instead of granting the offer, so a
 * late or second payment can never push an offer over its limits.
 */
export async function specialOfferUseStillAvailable(tx: Prisma.TransactionClient, paymentId: string, now = new Date()) {
  if (!(await specialOfferTablesReady(tx))) return true
  const redemption = await tx.specialOfferRedemption.findUnique({
    where: { paymentId },
    select: { id: true, offerId: true, clientId: true, status: true, reservationExpiresAt: true },
  })
  if (!redemption || redemption.status === "REDEEMED") return true
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "SpecialOffer" WHERE id = ${redemption.offerId} FOR UPDATE`)
  if (redemption.status === "RESERVED" && redemption.reservationExpiresAt > now) return true
  const offer = await tx.specialOffer.findUnique({
    where: { id: redemption.offerId },
    select: { maxRedemptions: true, maxRedemptionsPerClient: true },
  })
  if (!offer) return true
  const others = { id: { not: redemption.id } }
  const [total, client] = await Promise.all([
    tx.specialOfferRedemption.count({ where: { offerId: redemption.offerId, ...others, ...activeUseWhere(now) } }),
    tx.specialOfferRedemption.count({ where: { offerId: redemption.offerId, clientId: redemption.clientId, ...others, ...activeUseWhere(now) } }),
  ])
  try {
    assertSpecialOfferUsageAvailable(offer, { total, client })
    return true
  } catch (error) {
    if (error instanceof SpecialOfferError) return false
    throw error
  }
}

/**
 * Called inside the settlement transaction once the booking and credits are written, after
 * specialOfferUseStillAvailable allowed it. The paid offer counts as used from here on.
 */
export async function redeemSpecialOfferForPayment(tx: Prisma.TransactionClient, paymentId: string) {
  if (!(await specialOfferTablesReady(tx))) return
  await tx.specialOfferRedemption.updateMany({
    where: { paymentId, status: { in: ["RESERVED", "EXPIRED", "RELEASED"] } },
    data: { status: "REDEEMED", redeemedAt: new Date(), releasedAt: null },
  })
}

/** A fully refunded offer purchase gives the use back. */
export async function releaseSpecialOfferForFullyRefundedPayment(tx: Prisma.TransactionClient, paymentId: string) {
  if (!(await specialOfferTablesReady(tx))) return
  await tx.specialOfferRedemption.updateMany({
    where: { paymentId, status: "REDEEMED" },
    data: { status: "RELEASED", releasedAt: new Date() },
  })
}

// ---------------------------------------------------------------------------
// Campaign links: who an offer was sent to.

// Both addresses of an offer: the link the studio copies (/{subdomain}/offer/{token}) and the booking
// page it opens (/{subdomain}/book?offer={token}), which a studio may copy from the address bar.
// In HTML the "&" before offer= is written "&amp;".
const OFFER_LINK_PATTERN = /(?:\/offer\/|[?&]offer=|&amp;offer=)([A-Za-z0-9_-]{16,64})(?=[^A-Za-z0-9_-]|$)/g

/** Offer link tokens found in a campaign's text or HTML. */
export function extractSpecialOfferLinkTokens(...contents: Array<string | null | undefined>) {
  const tokens = new Set<string>()
  for (const content of contents) {
    if (!content) continue
    for (const match of content.matchAll(OFFER_LINK_PATTERN)) tokens.add(match[1])
  }
  return Array.from(tokens)
}

/**
 * Records the campaign's recipients for every "sent to" offer linked in it. The campaign queue calls
 * this inside its own transaction, so the emails are only queued if their recipients were recorded.
 */
export async function recordSpecialOfferRecipientsForCampaign(
  input: {
    studioId: string
    campaignId: string
    contents: Array<string | null | undefined>
    clientIds: string[]
  },
  client: Prisma.TransactionClient = db
) {
  const tokens = extractSpecialOfferLinkTokens(...input.contents)
  const clientIds = Array.from(new Set(input.clientIds.filter(Boolean)))
  if (tokens.length === 0 || clientIds.length === 0) return { offers: 0, recipients: 0 }
  // Checked first: inside a transaction a missing table would abort the whole campaign queue.
  if (!(await specialOfferTablesReady(client))) return { offers: 0, recipients: 0 }
  const offers = await client.specialOffer.findMany({
    where: { studioId: input.studioId, linkToken: { in: tokens } },
    select: { id: true },
  })
  let recipients = 0
  for (const offer of offers) {
    for (let index = 0; index < clientIds.length; index += 500) {
      const created = await client.specialOfferRecipient.createMany({
        data: clientIds.slice(index, index + 500).map((clientId) => ({
          offerId: offer.id,
          clientId,
          campaignId: input.campaignId,
        })),
        skipDuplicates: true,
      })
      recipients += created.count
    }
  }
  return { offers: offers.length, recipients }
}

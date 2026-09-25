import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "./db"
import { normalizeCurrencyCode, toMajorCurrencyAmount } from "./currency-minor-units"
import { inferLocationCurrency } from "./location-currency"
import type { BookingFlowPackOffer, StudioNormalBookingFlow } from "./booking-flow-config"
import { evaluateStoredSegment } from "./segments"
import { formatCurrency } from "./utils"
import { isStudioFeatureOn } from "./studio-features/store"

// Special offer links: a studio's own offer (for example "4 classes for €60, valid 35 days") with its
// own link. Customers who open the link see only that offer, pick a location and a class, and pay.
// The purchase runs through the normal booking checkout as a class pack built from the offer, so the
// price is always the server's and credits are granted exactly once by the usual settlement.

export const SPECIAL_OFFER_RESERVATION_MINUTES = 30
export const SPECIAL_OFFER_PACK_ID_PREFIX = "special-offer:"
export const SPECIAL_OFFER_MAX_CREDITS = 100
export const SPECIAL_OFFER_MAX_VALIDITY_DAYS = 730

export type SpecialOfferPrice = { locationId: string; amountMinor: number; currency: string }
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
  classTypeIds: string[]
  prices: Prisma.JsonValue
  startsAt: Date | null
  endsAt: Date | null
  maxRedemptions: number | null
  maxRedemptionsPerClient: number
  audience: SpecialOfferAudienceValue
  segmentIds: string[]
  endedAt: Date | null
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

export function isSpecialOfferLinkToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value)
}

export function isSpecialOfferPackId(value: unknown) {
  return typeof value === "string" && value.startsWith(SPECIAL_OFFER_PACK_ID_PREFIX)
}

export function buildSpecialOfferPath(subdomain: string, linkToken: string) {
  return `/${encodeURIComponent(subdomain)}/offer/${encodeURIComponent(linkToken)}`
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

export function buildSpecialOfferPackOffer(
  offer: Pick<SpecialOfferRecord, "id" | "name" | "description" | "credits" | "validityDays">,
  price: SpecialOfferPrice
): BookingFlowPackOffer {
  return {
    id: `${SPECIAL_OFFER_PACK_ID_PREFIX}${offer.id}`,
    label: offer.name,
    description: offer.description || "",
    packSize: offer.credits,
    discountPercent: 0,
    autoRenewEnabled: false,
    fixedPrice: toMajorCurrencyAmount(price.amountMinor, price.currency),
    expiresAfterDays: offer.validityDays ?? null,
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
  if (offer.classTypeIds.length > 0 && !offer.classTypeIds.includes(input.classTypeId)) {
    throw new SpecialOfferError("CLASS_NOT_OFFERED", "This offer can't be used for that class. Please choose another class.")
  }
  if (!(await clientCanUseSpecialOffer(offer, input.clientId))) {
    throw new SpecialOfferError("NOT_A_RECIPIENT", SPECIAL_OFFER_AUDIENCE_REFUSAL, 403)
  }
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
  return reserveSpecialOfferForCheckout({
    offerId: checkout.offer.id,
    studioId: input.studioId,
    clientId: input.clientId,
    reservationKey: `special-offer:${input.studioId}:${input.clientId}:${input.paymentAttemptId}`,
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
        metadata: input.metadata,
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

const OFFER_LINK_PATTERN = /\/offer\/([A-Za-z0-9_-]{16,64})(?=[^A-Za-z0-9_-]|$)/g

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

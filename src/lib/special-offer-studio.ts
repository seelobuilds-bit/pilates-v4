import { NextResponse } from "next/server"
import { db } from "./db"
import { requireStudioFeatureGate } from "./feature-gates"
import { getSession } from "./session"
import { isStudioFeatureOn } from "./studio-features/store"
import { campaignBaseUrl } from "./campaign-delivery-rendering"
import { normalizeCurrencyCode, toMinorCurrencyAmount } from "./currency-minor-units"
import {
  buildSpecialOfferPath,
  parseSpecialOfferPrices,
  resolveStudioLocationCurrency,
  specialOfferState,
  type SpecialOfferRecord,
} from "./special-offers"
import type { SpecialOfferAdminScope } from "./special-offer-admin"

// Staff side of special offer links: access, the form's choices, and each offer's uses and money.

export const SPECIAL_OFFERS_SCHEMA_PENDING_MESSAGE =
  "Special offers need a database update before they can be used. Please contact CURRENT."

export async function requireSpecialOfferStudioAccess() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  const studioId = session.user.studioId
  const disabled = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
  if (disabled) return { response: disabled }
  if (!(await isStudioFeatureOn(studioId, "offers.offerLinks"))) {
    return {
      response: NextResponse.json(
        { error: "Special offer links are not switched on for this studio.", code: "OFFERS_OFF" },
        { status: 404 }
      ),
    }
  }
  return { studioId, userId: session.user.id as string | undefined }
}

export async function loadSpecialOfferAdminScope(studioId: string) {
  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      subdomain: true,
      timezone: true,
      stripeCurrency: true,
      stripeAccounts: { select: { locationId: true, currency: true, disabledAt: true, status: true } },
      locations: {
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, city: true, state: true, zipCode: true, timezone: true },
      },
      classTypes: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } },
      segments: { orderBy: { createdAt: "desc" }, select: { id: true, name: true, clientCount: true } },
    },
  })
  if (!studio) return null
  const locations = studio.locations.map((location) => ({
    id: location.id,
    name: location.name,
    currency: resolveStudioLocationCurrency(studio, location),
  }))
  const scope: SpecialOfferAdminScope = {
    locations,
    classTypeIds: studio.classTypes.map((classType) => classType.id),
    segmentIds: studio.segments.map((segment) => segment.id),
  }
  return {
    subdomain: studio.subdomain,
    timeZone: studio.timezone,
    scope,
    classTypes: studio.classTypes,
    segments: studio.segments,
  }
}

export function specialOfferPublicUrl(subdomain: string, linkToken: string) {
  return new URL(buildSpecialOfferPath(subdomain, linkToken), campaignBaseUrl()).toString()
}

type MoneyByCurrency = Record<string, number>

function addMoney(target: MoneyByCurrency, currency: string, amountMinor: number) {
  const key = normalizeCurrencyCode(currency)
  target[key] = (target[key] || 0) + amountMinor
}

/** Uses and money per offer. Money is what customers paid, less any part refunds (full refunds give the use back). */
export async function loadSpecialOfferStats(studioId: string, offerIds: string[]) {
  const stats = new Map<string, { used: number; inCheckout: number; recipients: number; money: MoneyByCurrency }>()
  for (const id of offerIds) stats.set(id, { used: 0, inCheckout: 0, recipients: 0, money: {} })
  if (offerIds.length === 0) return stats
  const now = new Date()
  const [redeemed, reserved, recipients] = await Promise.all([
    db.specialOfferRedemption.findMany({
      where: { studioId, offerId: { in: offerIds }, status: "REDEEMED" },
      select: {
        offerId: true,
        amountMinor: true,
        currency: true,
        payment: { select: { refundedAmount: true, currency: true } },
      },
    }),
    db.specialOfferRedemption.groupBy({
      by: ["offerId"],
      where: { studioId, offerId: { in: offerIds }, status: "RESERVED", reservationExpiresAt: { gt: now } },
      _count: { _all: true },
    }),
    db.specialOfferRecipient.groupBy({
      by: ["offerId"],
      where: { offerId: { in: offerIds } },
      _count: { _all: true },
    }),
  ])
  for (const redemption of redeemed) {
    const entry = stats.get(redemption.offerId)
    if (!entry) continue
    entry.used += 1
    const refundedMinor = redemption.payment?.refundedAmount
      ? toMinorCurrencyAmount(redemption.payment.refundedAmount, redemption.payment.currency || redemption.currency)
      : 0
    addMoney(entry.money, redemption.currency, Math.max(0, redemption.amountMinor - refundedMinor))
  }
  for (const row of reserved) {
    const entry = stats.get(row.offerId)
    if (entry) entry.inCheckout = row._count._all
  }
  for (const row of recipients) {
    const entry = stats.get(row.offerId)
    if (entry) entry.recipients = row._count._all
  }
  return stats
}

export function presentSpecialOffer(
  offer: SpecialOfferRecord & { createdAt: Date },
  input: {
    subdomain: string
    stats?: { used: number; inCheckout: number; recipients: number; money: MoneyByCurrency }
    locationNames: Map<string, string>
    now?: Date
  }
) {
  const prices = parseSpecialOfferPrices(offer.prices)
  return {
    id: offer.id,
    name: offer.name,
    description: offer.description,
    credits: offer.credits,
    validityDays: offer.validityDays,
    unlimited: Boolean(offer.unlimited),
    classTypeIds: offer.classTypeIds,
    prices: prices.map((price) => ({
      ...price,
      locationName: input.locationNames.get(price.locationId) || "Location",
    })),
    startsAt: offer.startsAt?.toISOString() || null,
    endsAt: offer.endsAt?.toISOString() || null,
    endedAt: offer.endedAt?.toISOString() || null,
    maxRedemptions: offer.maxRedemptions,
    maxRedemptionsPerClient: offer.maxRedemptionsPerClient,
    audience: offer.audience,
    segmentIds: offer.segmentIds,
    creditsOnly: Boolean(offer.creditsOnly),
    newClientsOnly: Boolean(offer.newClientsOnly),
    state: specialOfferState(offer, input.now),
    url: specialOfferPublicUrl(input.subdomain, offer.linkToken),
    createdAt: offer.createdAt.toISOString(),
    stats: input.stats || { used: 0, inCheckout: 0, recipients: 0, money: {} },
  }
}

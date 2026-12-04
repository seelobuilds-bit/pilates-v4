import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveClassBookingFlowForLocation } from "@/lib/booking-flow-config"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import {
  addMembershipAuditNote,
  describeMembershipActor,
  formatMembershipNoteMoney,
  type MembershipActionActor,
} from "@/lib/membership-audit-notes"
import {
  classifyPlanForPriceMove,
  planBelongsToMembershipOffer,
  validMembershipMovePrice,
  PRICE_MOVE_STATUSES,
  type PriceMoveGroup,
  type PriceMoveOffer,
  type PriceMovePlan,
} from "@/lib/membership-price-move-rules"

// Products page > a membership > "Members already on it". Shows, per location, who still
// pays more than today's price, and moves them down to it from their next renewal when the
// owner presses the button. Only ever lowers a price: a member is never charged more than
// they signed up for. See membership-price-move-rules.ts for the rules themselves.

const PLAN_SELECT = {
  id: true,
  clientId: true,
  title: true,
  status: true,
  kind: true,
  pricePerCycle: true,
  currency: true,
  creditsPerInterval: true,
  billingInterval: true,
  billingIntervalCount: true,
  nextChargeAt: true,
  stripeSubscriptionId: true,
  cancelledAt: true,
  metadata: true,
  locationId: true,
  client: { select: { firstName: true, lastName: true } },
} satisfies Prisma.ClientBookingPlanSelect

type LoadedPlan = Prisma.ClientBookingPlanGetPayload<{ select: typeof PLAN_SELECT }>

export type MembershipPriceLocation = {
  locationId: string
  locationName: string
  currency: string
  /** Today's price for new buyers there; null when it follows the class price. */
  price: number | null
  paysMore: Array<{ name: string; price: number }>
  renewingNow: number
  paysLess: number
  samePrice: number
}

export type MembershipPriceOverview = {
  offerId: string
  label: string
  locations: MembershipPriceLocation[]
}

function clientName(plan: LoadedPlan) {
  return `${plan.client.firstName ?? ""} ${plan.client.lastName ?? ""}`.trim() || "A member"
}

async function loadStudioMembershipSetup(studioId: string, offerId: string) {
  const [studio, appConfig, locations, routes] = await Promise.all([
    db.studio.findUnique({ where: { id: studioId }, select: { stripeCurrency: true } }),
    db.studioAppConfig.findUnique({ where: { studioId }, select: { bookingFlowConfig: true } }),
    db.location.findMany({ where: { studioId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.paymentRoute.findMany({
      where: { studioId, purpose: "ON_SESSION", status: "ACTIVE", locationId: { not: null } },
      select: { locationId: true, currency: true },
    }),
  ])
  if (!studio) return null
  const currencyByLocation = new Map<string, string>()
  for (const route of routes) {
    if (route.locationId && !currencyByLocation.has(route.locationId)) currencyByLocation.set(route.locationId, route.currency)
  }
  const perLocation = locations.map((location) => {
    // The same price a new buyer is charged there (studio price, then the location's own).
    const flow = resolveClassBookingFlowForLocation({
      studioConfig: appConfig?.bookingFlowConfig,
      locationId: location.id,
      locationName: location.name,
    })
    const offer = flow.subscriptionOffers.find((candidate) => candidate.id === offerId) || null
    return {
      location,
      currency: normalizeCurrencyCode(currencyByLocation.get(location.id) || studio.stripeCurrency || "eur"),
      offer,
      price: offer && validMembershipMovePrice(offer.fixedPrice) ? offer.fixedPrice : null,
    }
  })
  const offer = perLocation.find((entry) => entry.offer)?.offer || null
  return { perLocation, offer }
}

function toMoveOffer(offer: { id: string; label: string; creditsPerInterval: number; billingInterval: string; intervalCount: number }): PriceMoveOffer {
  return {
    id: offer.id,
    label: offer.label,
    creditsPerInterval: offer.creditsPerInterval,
    billingInterval: offer.billingInterval,
    intervalCount: offer.intervalCount,
  }
}

async function loadOfferPlans(studioId: string, locationIds: string[], offer: PriceMoveOffer) {
  const plans = await db.clientBookingPlan.findMany({
    where: {
      studioId,
      kind: "MEMBERSHIP",
      locationId: { in: locationIds },
      status: { in: [...PRICE_MOVE_STATUSES, "billing"] },
      cancelledAt: null,
    },
    select: PLAN_SELECT,
  })
  return plans.filter((plan) => planBelongsToMembershipOffer(plan as PriceMovePlan, offer))
}

export async function loadMembershipPriceOverview(input: {
  studioId: string
  offerId: string
  now?: Date
}): Promise<MembershipPriceOverview | null> {
  const now = input.now || new Date()
  const setup = await loadStudioMembershipSetup(input.studioId, input.offerId)
  if (!setup?.offer) return null
  const locationsWithOffer = setup.perLocation.filter((entry) => entry.offer)
  const plans = await loadOfferPlans(
    input.studioId,
    locationsWithOffer.map((entry) => entry.location.id),
    toMoveOffer(setup.offer)
  )

  const locations = locationsWithOffer.map<MembershipPriceLocation>((entry) => {
    const result: MembershipPriceLocation = {
      locationId: entry.location.id,
      locationName: entry.location.name,
      currency: entry.currency,
      price: entry.price,
      paysMore: [],
      renewingNow: 0,
      paysLess: 0,
      samePrice: 0,
    }
    if (entry.price === null) return result
    for (const plan of plans) {
      if (plan.locationId !== entry.location.id) continue
      const group = classifyPlanForPriceMove({ plan: plan as PriceMovePlan, newPrice: entry.price, currency: entry.currency, now })
      if (group === "pays_more") result.paysMore.push({ name: clientName(plan), price: plan.pricePerCycle as number })
      else if (group === "renewing_now") result.renewingNow += 1
      else if (group === "pays_less") result.paysLess += 1
      else if (group === "same_price") result.samePrice += 1
    }
    result.paysMore.sort((a, b) => a.name.localeCompare(b.name))
    return result
  })
  return { offerId: setup.offer.id, label: setup.offer.label, locations }
}

export type MembershipPriceMoveResult = {
  moved: number
  skippedRenewingNow: number
  price: number
  currency: string
}

/**
 * Moves every member at one location who pays more than today's price down to it. The
 * change shows from their next renewal; nothing is charged or refunded now. Each member is
 * re-checked under a row lock, so a renewal that starts in the meantime is left alone.
 */
export async function moveMembersToCurrentPrice(input: {
  studioId: string
  offerId: string
  locationId: string
  /** The price the owner saw on screen; refused if the saved price has changed since. */
  expectedPrice: number
  actor: MembershipActionActor
  now?: Date
}): Promise<{ ok: true; result: MembershipPriceMoveResult } | { ok: false; error: string; status: number }> {
  const now = input.now || new Date()
  const setup = await loadStudioMembershipSetup(input.studioId, input.offerId)
  const entry = setup?.perLocation.find((candidate) => candidate.location.id === input.locationId && candidate.offer)
  if (!setup?.offer || !entry?.offer) {
    return { ok: false, status: 404, error: "That membership isn't sold at this location any more. Refresh the page." }
  }
  if (entry.price === null) {
    return { ok: false, status: 400, error: "This membership's price follows the class, so there is no single price to move members to." }
  }
  if (Math.round(entry.price * 100) !== Math.round(input.expectedPrice * 100)) {
    return { ok: false, status: 409, error: "The price was changed since you opened this page. Refresh the page and try again." }
  }
  const price = entry.price
  const currency = entry.currency
  const offer = toMoveOffer(entry.offer)
  const candidates = (await loadOfferPlans(input.studioId, [input.locationId], offer)).filter(
    (plan) => classifyPlanForPriceMove({ plan: plan as PriceMovePlan, newPrice: price, currency, now }) === "pays_more"
  )

  let moved = 0
  let skippedRenewingNow = 0
  for (const candidate of candidates) {
    const outcome = await db.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${candidate.id} FOR UPDATE`)
      const plan = await tx.clientBookingPlan.findFirst({
        where: { id: candidate.id, studioId: input.studioId, locationId: input.locationId },
        select: PLAN_SELECT,
      })
      if (!plan || !planBelongsToMembershipOffer(plan as PriceMovePlan, offer)) return "gone" as const
      const group: PriceMoveGroup = classifyPlanForPriceMove({ plan: plan as PriceMovePlan, newPrice: price, currency, now: new Date() })
      if (group === "renewing_now") return "renewing_now" as const
      if (group !== "pays_more") return "gone" as const
      const charging = await tx.membershipBillingAttempt.count({
        where: { clientBookingPlanId: plan.id, status: "PROCESSING" },
      })
      if (charging > 0) return "renewing_now" as const

      const metadata =
        plan.metadata && typeof plan.metadata === "object" && !Array.isArray(plan.metadata)
          ? (plan.metadata as Record<string, unknown>)
          : {}
      const history = Array.isArray(metadata.priceChanges) ? metadata.priceChanges.slice(-19) : []
      const updated = await tx.clientBookingPlan.updateMany({
        where: {
          id: plan.id,
          status: plan.status,
          pricePerCycle: plan.pricePerCycle,
          nextChargeAt: plan.nextChargeAt,
        },
        data: {
          pricePerCycle: price,
          metadata: {
            ...metadata,
            priceChanges: [
              ...history,
              {
                from: plan.pricePerCycle,
                to: price,
                currency,
                offerId: offer.id,
                at: now.toISOString(),
                by: describeMembershipActor(input.actor),
                source: "products_page_move_to_current_price",
              },
            ],
          } as Prisma.InputJsonObject,
        },
      })
      if (updated.count !== 1) return "renewing_now" as const
      return { moved: true as const, clientId: plan.clientId, title: plan.title, from: plan.pricePerCycle as number }
    })
    if (outcome === "renewing_now") skippedRenewingNow += 1
    if (typeof outcome === "object") {
      moved += 1
      await addMembershipAuditNote({
        studioId: input.studioId,
        clientId: outcome.clientId,
        actor: input.actor,
        content: `${outcome.title} price lowered from ${formatMembershipNoteMoney(outcome.from, currency)} to ${formatMembershipNoteMoney(price, currency)} by ${describeMembershipActor(input.actor)}, from the next renewal. Nothing was charged or refunded.`,
      })
    }
  }
  return { ok: true, result: { moved, skippedRenewingNow, price, currency } }
}

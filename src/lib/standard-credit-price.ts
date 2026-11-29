import { classAccessRulesFromConfig, hasClassAccessRules } from "./class-access-rules"
import { db } from "@/lib/db"
import {
  calculateBookingFlowPrice,
  parseStudioBookingFlowConfig,
  resolveBookingFlowOffer,
  resolveClassBookingFlowForLocation,
} from "@/lib/booking-flow-config"
import { resolveBookingFlowPresentationConfig } from "@/lib/booking-flow-presentation"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"

// Credits bought on their own ("Buy credits only", gifts, the apps) are priced from the location's
// normal class: the price most of that location's upcoming classes cost. They never take the price
// of whichever class happened to be on screen (Riverflow RRF-040: one ordinary credit sold at the
// €60/€70 retreat price).

const LOOKAHEAD_DAYS = 56

export type CreditPriceCandidate = {
  classTypeId: string
  price: number
  sessionCount: number
}

/**
 * The price most classes have (by number of upcoming classes; a tie goes to the lower price), then
 * the busiest class type at that price. Free classes never set a credit's price.
 */
export function pickStandardCreditClassType(candidates: readonly CreditPriceCandidate[]) {
  const paid = candidates.filter((entry) => entry.price > 0 && entry.sessionCount > 0)
  if (paid.length === 0) return null
  const sessionsByPrice = new Map<number, number>()
  for (const entry of paid) {
    const key = Math.round(entry.price * 100)
    sessionsByPrice.set(key, (sessionsByPrice.get(key) || 0) + entry.sessionCount)
  }
  const [standardPriceKey] = [...sessionsByPrice.entries()].sort(
    ([leftPrice, leftCount], [rightPrice, rightCount]) => rightCount - leftCount || leftPrice - rightPrice
  )[0]
  const atStandardPrice = paid
    .filter((entry) => Math.round(entry.price * 100) === standardPriceKey)
    .sort((left, right) => right.sessionCount - left.sessionCount || left.classTypeId.localeCompare(right.classTypeId))
  return atStandardPrice[0]?.classTypeId || null
}

/**
 * The app's "buy credits" catalogue offers what create-credit-purchase-intent sells: at each
 * location only its standard class type (so the price shown is the price charged, with no
 * CREDIT_OFFER_CHANGED refresh loop), and never an event. A location with no standard class type
 * (or none in the catalogue) keeps every non-event class type, as before.
 */
export function selectCreditCatalogSessions<
  T extends { location: { id: string }; classType: { id: string; bookingFlowConfig?: unknown } },
>(sessions: readonly T[], standardByLocation: ReadonlyMap<string, string>): T[] {
  const nonEvents = sessions.filter((session) => !classEventSettingsFromConfig(session.classType.bookingFlowConfig).isEvent)
  const locationsWithStandard = new Set(
    nonEvents
      .filter((session) => standardByLocation.get(session.location.id) === session.classType.id)
      .map((session) => session.location.id)
  )
  return nonEvents.filter(
    (session) =>
      !locationsWithStandard.has(session.location.id) ||
      session.classType.id === standardByLocation.get(session.location.id)
  )
}

type PricedClassType = { id: string; price: number; bookingFlowConfig: unknown }

function singleBookingPrice(input: {
  studioConfig: unknown
  classType: PricedClassType
  location: { id: string; name: string }
}) {
  const flow = resolveClassBookingFlowForLocation({
    studioConfig: input.studioConfig,
    classOverride: input.classType.bookingFlowConfig,
    locationId: input.location.id,
    locationName: input.location.name,
  })
  const offer = resolveBookingFlowOffer(
    flow,
    "single",
    flow.defaultSelection.mode === "single" ? flow.defaultSelection.offerId : null
  )
  return calculateBookingFlowPrice({
    basePrice: input.classType.price,
    bookingType: "single",
    flow,
    offerId: offer?.id,
  })
}

/** Location id → the class type whose price a credit bought on its own should use. */
export async function resolveStandardCreditClassTypes(input: {
  studioId: string
  bookingFlowConfig: unknown
  locations: readonly { id: string; name: string }[]
  now?: Date
}) {
  const result = new Map<string, string>()
  if (input.locations.length === 0) return result
  const now = input.now || new Date()
  const hidden = new Set(
    resolveBookingFlowPresentationConfig(parseStudioBookingFlowConfig(input.bookingFlowConfig)).hiddenClassTypeIds
  )
  const [classTypes, sessionCounts] = await Promise.all([
    db.classType.findMany({
      where: { studioId: input.studioId, isActive: true },
      select: { id: true, price: true, bookingFlowConfig: true },
    }),
    db.classSession.groupBy({
      by: ["locationId", "classTypeId"],
      where: {
        studioId: input.studioId,
        locationId: { in: input.locations.map((location) => location.id) },
        startTime: { gte: now, lt: new Date(now.getTime() + LOOKAHEAD_DAYS * 24 * 60 * 60 * 1000) },
      },
      _count: { _all: true },
    }),
  ])
  // Events never set the price of an ordinary credit. Nor does a class with its own "who can book"
  // switches (new customers only, no welcome offer): what is sold as plain credits, and whether
  // the welcome offer is among it, must not follow one special class.
  const visibleTypes = classTypes.filter(
    (classType) =>
      !hidden.has(classType.id) &&
      !classEventSettingsFromConfig(classType.bookingFlowConfig).isEvent &&
      !hasClassAccessRules(classAccessRulesFromConfig(classType.bookingFlowConfig))
  )
  for (const location of input.locations) {
    const counts = new Map(
      sessionCounts
        .filter((entry) => entry.locationId === location.id)
        .map((entry) => [entry.classTypeId, entry._count._all])
    )
    const scheduled = visibleTypes.filter((classType) => (counts.get(classType.id) || 0) > 0)
    // With nothing paid on this location's timetable, the class the customer chose sets the price.
    if (scheduled.length === 0) continue
    const standard = pickStandardCreditClassType(
      scheduled.map((classType) => ({
        classTypeId: classType.id,
        price: singleBookingPrice({ studioConfig: input.bookingFlowConfig, classType, location }),
        sessionCount: counts.get(classType.id) || 0,
      }))
    )
    if (standard) result.set(location.id, standard)
  }
  return result
}

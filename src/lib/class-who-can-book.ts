import { serializeClassAccessRules, type ClassAccessRules } from "./class-access-rules"

// The "Who can book and how" panel on a class type (Classes > a class): what the form saves, the
// one-line summary at the top, and the list of offers that cover the class. No rules live here:
// the switches are the event ticks (class-event-settings.ts) and class-access-rules.ts.

export type EventTicksForPanel = { isEvent: boolean; showOnBookingPage: boolean; creditsCanPay: boolean }

/**
 * What the class type form sends as bookingFlowConfig: the class's own prices (only while that
 * switch is on), the event ticks as the form already serialises them, and the "who can book"
 * switches. Null when the class has none of them, as before.
 */
export function buildClassBookingFlowConfigForSave(input: {
  /** The class's own prices and options, or null when it follows the studio's. */
  override: Record<string, unknown> | null
  /** The event ticks, already serialised by the form (null when it isn't an event). */
  event: unknown
  access: ClassAccessRules
}): Record<string, unknown> | null {
  const { event: _event, access: _access, ...ownPrices } = input.override || {}
  void _event
  void _access
  const access = serializeClassAccessRules(input.access)
  const result: Record<string, unknown> = {
    ...ownPrices,
    ...(input.override || input.event ? { event: input.event ?? null } : {}),
    ...(access ? { access } : {}),
  }
  return input.override || input.event || access ? result : null
}

/** The sentence at the top of the panel: how this class can be booked right now. */
export function describeWhoCanBook(input: { event: EventTicksForPanel; access: ClassAccessRules; welcomeOfferOn: boolean }) {
  const who = input.access.newCustomersOnly ? "Only people who have never booked with you can book it" : "Anyone can book it"
  if (input.event.isEvent) {
    return `${who}, at its own price. ${
      input.event.creditsCanPay
        ? "A class credit can pay for a place too."
        : "Memberships, packs and other class credits can't be used: everyone pays separately."
    } The welcome offer, packs and memberships aren't sold with it.`
  }
  const welcome = !input.welcomeOfferOn
    ? ""
    : input.access.noIntroOffer
      ? " The welcome offer can't be bought with it."
      : " New people can start with your welcome offer here."
  return `${who}, paying your usual prices or using class credits from a pack, membership or gift.${welcome}`
}

export type OfferCoveringClass = { id: string; name: string; onlySomeClasses: boolean }

/**
 * The live special offers and active discount codes that can be used with this class. An offer or
 * code with no classes ticked covers every class. Events are never part of a special offer.
 */
export function offersCoveringClass(input: {
  classTypeId: string
  isEvent: boolean
  specialOffers: ReadonlyArray<{ id: string; name: string; state: string; creditsOnly?: boolean; classTypeIds: readonly string[] }>
  codes: ReadonlyArray<{ id: string; name: string; code: string; active: boolean; classTypeIds: readonly string[] }>
}) {
  const covers = (classTypeIds: readonly string[]) => classTypeIds.length === 0 || classTypeIds.includes(input.classTypeId)
  const specialOffers: OfferCoveringClass[] = input.isEvent
    ? []
    : input.specialOffers
        // An offer bought without picking a class has no first class to restrict.
        .filter((offer) => offer.state === "LIVE" && (offer.creditsOnly || covers(offer.classTypeIds)))
        .map((offer) => ({ id: offer.id, name: offer.name, onlySomeClasses: !offer.creditsOnly && offer.classTypeIds.length > 0 }))
  const codes: OfferCoveringClass[] = input.codes
    .filter((code) => code.active && covers(code.classTypeIds))
    .map((code) => ({ id: code.id, name: `${code.code} (${code.name})`, onlySomeClasses: code.classTypeIds.length > 0 }))
  return { specialOffers, codes }
}

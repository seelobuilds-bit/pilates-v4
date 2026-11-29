// Events (retreats, workshops): three ticks on a class type, stored in ClassType.bookingFlowConfig
// under "event" (no database change).
// - isEvent: sold only at its own drop-in price (several places and discount codes allowed; no
//   intro offers, packs, memberships or class credits), bookable as far ahead as it is scheduled,
//   and listed in the studio's events booking box for its website.
// - showOnBookingPage: also listed on the normal booking page, timetable and app schedule.
// - creditsCanPay: class credits (pack, membership, gift or added credits) may pay for it.
// - showDescription (29 Nov 2026): the class type's description is shown on the event's booking
//   page and in the events box. On unless unticked; stored only when off, as hideDescription: true,
//   so events saved before keep their stored shape and show their description.

export type ClassEventSettings = {
  isEvent: boolean
  showOnBookingPage: boolean
  creditsCanPay: boolean
  /** Undefined means shown (the default). */
  showDescription?: boolean
}

export const NOT_AN_EVENT: ClassEventSettings = { isEvent: false, showOnBookingPage: false, creditsCanPay: false }

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      return asRecord(JSON.parse(value))
    } catch {
      return null
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** The "event" block itself. Anything missing or invalid means "not an event". */
export function parseClassEventSettings(value: unknown): ClassEventSettings {
  const record = asRecord(value)
  if (!record || record.isEvent !== true) return { ...NOT_AN_EVENT }
  return {
    isEvent: true,
    showOnBookingPage: record.showOnBookingPage === true,
    creditsCanPay: record.creditsCanPay === true,
    ...(record.hideDescription === true ? { showDescription: false } : {}),
  }
}

/** Whether an event's description is shown to customers (booking page, events box). */
export function eventShowsDescription(settings: Pick<ClassEventSettings, "isEvent" | "showDescription">) {
  return !settings.isEvent || settings.showDescription !== false
}

/** The description customers may see for this class type: null when an event hides it. */
export function publicClassTypeDescription(classType: { description: string | null | undefined; bookingFlowConfig?: unknown }) {
  const description = classType.description?.trim() || null
  if (!description) return null
  return eventShowsDescription(classEventSettingsFromConfig(classType.bookingFlowConfig)) ? description : null
}

/** Reads the event ticks from a class type's whole bookingFlowConfig. */
export function classEventSettingsFromConfig(bookingFlowConfig: unknown): ClassEventSettings {
  return parseClassEventSettings(asRecord(bookingFlowConfig)?.event)
}

/** The "event" block as stored on the class type. */
export type StoredClassEventSettings = {
  isEvent: true
  showOnBookingPage: boolean
  creditsCanPay: boolean
  hideDescription?: true
}

/** The value stored on the class type, or null when it isn't an event. */
export function serializeClassEventSettings(settings: ClassEventSettings): StoredClassEventSettings | null {
  if (!settings.isEvent) return null
  return {
    isEvent: true,
    showOnBookingPage: settings.showOnBookingPage,
    creditsCanPay: settings.creditsCanPay,
    ...(settings.showDescription === false ? { hideDescription: true as const } : {}),
  }
}

/** Events that are not also shown on the booking page stay off the normal timetable and app. */
export function isHiddenFromNormalBooking(bookingFlowConfig: unknown) {
  const event = classEventSettingsFromConfig(bookingFlowConfig)
  return event.isEvent && !event.showOnBookingPage
}

export type EventBookingRequest = {
  bookingType: string | null | undefined
  useCredit: boolean
  creditGrantId: unknown
  futureMembershipPlanId: unknown
  addPerson: boolean
}

export const EVENT_SINGLE_PRICE_ONLY_MESSAGE = "Events are booked at their own price only."
export const EVENT_NO_CREDITS_MESSAGE = "Class credits can't be used for this event. Please pay the event price."
export const EVENT_BOOKED_ALONE_MESSAGE = "Please book events on their own, separately from other classes."

/**
 * The event rules for one checkout. Returns null when the request may go ahead.
 * Several places and discount codes are always fine; credits only when the event allows them.
 */
export function eventBookingRuleError(input: {
  events: readonly ClassEventSettings[]
  request: EventBookingRequest
}) {
  const eventCount = input.events.filter((event) => event.isEvent).length
  if (eventCount === 0) return null
  if (eventCount !== input.events.length) return EVENT_BOOKED_ALONE_MESSAGE
  const bookingType = input.request.bookingType || "single"
  if (bookingType !== "single") return EVENT_SINGLE_PRICE_ONLY_MESSAGE
  const creditsAllowed = input.events.every((event) => event.creditsCanPay)
  const wantsCredits =
    input.request.useCredit ||
    Boolean(input.request.creditGrantId) ||
    (typeof input.request.futureMembershipPlanId === "string" && input.request.futureMembershipPlanId.trim().length > 0)
  if (wantsCredits && !creditsAllowed) return EVENT_NO_CREDITS_MESSAGE
  return null
}

/** Whether existing class credits may be applied to a checkout that includes these classes. */
export function creditsMayPayFor(events: readonly ClassEventSettings[]) {
  return events.every((event) => !event.isEvent || event.creditsCanPay)
}

/** Events can be booked as far ahead as they are scheduled. */
export function skipsBookingWindow(events: readonly ClassEventSettings[]) {
  return events.length > 0 && events.every((event) => event.isEvent)
}

export const EVENTS_LOOKAHEAD_DAYS = 366

export type EventPriceAtLocation = { locationName: string; price: number; currency: string }

/** "Event price: €70.00 per place", or one price per location when they differ (class type page). */
export function describeEventPrices(
  prices: readonly EventPriceAtLocation[],
  format: (amount: number, currency: string) => string
) {
  if (prices.length === 0) return null
  const labels = prices.map((entry) => format(entry.price, entry.currency))
  if (labels.every((label) => label === labels[0])) return `Event price: ${labels[0]} per place`
  return `Event price per place: ${prices.map((entry, index) => `${labels[index]} at ${entry.locationName}`).join(" · ")}`
}

/** The price line shown under an event's name in the events box and at the event checkout. */
export function eventPriceLine(formattedPrice: string) {
  return `Event · ${formattedPrice} per place`
}

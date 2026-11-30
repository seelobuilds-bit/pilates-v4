import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Booking page review round, 26 September 2026: events (the three class type ticks, the events
// box for a studio's website, event-only checkout, visibility) and the one-tick terms and waiver.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// Resolve the Next.js "@/" alias so the real helpers load under ts-node.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  const resolvedRequest = request.startsWith("@/") ? join(root, "src", request.slice(2)) : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

/* eslint-disable @typescript-eslint/no-require-imports */
const events = require("../../src/lib/class-event-settings") as typeof import("../../src/lib/class-event-settings")
const flow = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
const embed = require("../../src/lib/events-embed-code") as typeof import("../../src/lib/events-embed-code")
const waiver = require("../../src/lib/studio-waiver") as typeof import("../../src/lib/studio-waiver")
const reformed = require("../../src/lib/reformed-booking-flow-config") as typeof import("../../src/lib/reformed-booking-flow-config")
const publicEvents = require("../../src/lib/public-events") as typeof import("../../src/lib/public-events")
const offerFlow = require("../../src/lib/special-offer-flow") as typeof import("../../src/lib/special-offer-flow")
/* eslint-enable @typescript-eslint/no-require-imports */

// ---------------------------------------------------------------------------------------------
// 1. The three ticks, stored in ClassType.bookingFlowConfig under "event" (no database change).
assert.deepEqual(events.parseClassEventSettings(null), events.NOT_AN_EVENT)
assert.deepEqual(events.parseClassEventSettings({ showOnBookingPage: true, creditsCanPay: true }), events.NOT_AN_EVENT, "sub-ticks mean nothing without This is an event")
assert.deepEqual(events.parseClassEventSettings({ isEvent: true }), { isEvent: true, showOnBookingPage: false, creditsCanPay: false }, "both sub-ticks default off")
assert.deepEqual(events.parseClassEventSettings({ isEvent: "yes", creditsCanPay: true }), events.NOT_AN_EVENT)
assert.deepEqual(
  events.classEventSettingsFromConfig(JSON.stringify({ event: { isEvent: true, showOnBookingPage: true, creditsCanPay: false } })),
  { isEvent: true, showOnBookingPage: true, creditsCanPay: false }
)
assert.equal(events.serializeClassEventSettings(events.NOT_AN_EVENT), null)
assert.deepEqual(events.serializeClassEventSettings({ isEvent: true, showOnBookingPage: false, creditsCanPay: true }), { isEvent: true, showOnBookingPage: false, creditsCanPay: true })

// The class pricing parser keeps the event block, and an event-only config is not a price override.
const eventOnly = flow.parseClassBookingFlowOverride({ event: { isEvent: true, creditsCanPay: true } })
assert.deepEqual(eventOnly?.event, { isEvent: true, showOnBookingPage: false, creditsCanPay: true })
assert.equal(flow.classBookingFlowOverrideHasPricing(eventOnly), false)
assert.equal(flow.classBookingFlowOverrideHasPricing(flow.parseClassBookingFlowOverride({ event: { isEvent: true }, singleOffers: [{ id: "drop", label: "Drop-in", price: 70 }] })), true)
assert.deepEqual(
  flow.resolveClassBookingFlow({ studioConfig: null, classOverride: { event: { isEvent: true } } }).singleOffers,
  [flow.EVENT_SINGLE_OFFER],
  "an event with no price override of its own is sold at its class price (not the studio's drop-in offers)"
)
assert.equal(flow.parseClassBookingFlowOverride({ event: { isEvent: false } })?.event ?? null, null)

// ---------------------------------------------------------------------------------------------
// 1b. An event sells at its OWN price (review blocker, 26 Sep): the class type's price, or the class
// type's own drop-in offer and per-location prices. Never the studio's drop-in or location prices.
const reformedConfig = reformed.buildReformedBookingFlowConfig()
const singlePriceAt = (classOverride: unknown, locationName: string, offerId: string | null = null) =>
  flow.calculateBookingFlowPrice({
    basePrice: 250,
    bookingType: "single",
    flow: flow.resolveClassBookingFlowForLocation({ studioConfig: reformedConfig, classOverride, locationName }),
    offerId,
  })
// The same €250 class type, not an event, takes Reformed's location drop-in (the bug the review found).
assert.equal(singlePriceAt(null, "Donegal Town"), 21)
assert.equal(singlePriceAt(null, "Enniskillen"), 17)
const retreat = { event: { isEvent: true } }
for (const locationName of ["Donegal Town", "Enniskillen"]) {
  assert.equal(singlePriceAt(retreat, locationName), 250, `a 250 event is 250 at ${locationName}`)
  assert.equal(singlePriceAt(retreat, locationName, "single-drop-in"), 250, "the studio's drop-in offer id can't pull in its price")
  assert.equal(flow.resolveEventSinglePrice({ basePrice: 250, studioConfig: reformedConfig, classOverride: retreat, locationName }), 250)
  const eventFlow = flow.resolveClassBookingFlowForLocation({ studioConfig: reformedConfig, classOverride: retreat, locationName })
  assert.deepEqual(eventFlow.enabledModes, ["single"], "drop-in only")
  assert.equal(eventFlow.singleOffers.length, 1, "one price per event")
  assert.deepEqual([eventFlow.packOffers.length, eventFlow.subscriptionOffers.length, eventFlow.introOffers.length], [0, 0, 0])
  assert.equal(eventFlow.maxAdvanceBookingDays, reformedConfig.normal.maxAdvanceBookingDays, "studio settings other than prices stay")
}
// Without a location (the public API) an event is still drop-in only at its own price.
assert.deepEqual(flow.resolveClassBookingFlow({ studioConfig: reformedConfig, classOverride: retreat }).enabledModes, ["single"])
// The class type's own per-location price is honoured; other locations use its own price.
const retreatWithLocationPrice = {
  event: { isEvent: true },
  locationOverrides: [
    {
      locationName: "Enniskillen",
      singleOffers: [{ id: "retreat-enniskillen", label: "Retreat", description: "", pricingMode: "fixedPrice", fixedPrice: 200, discountPercent: null }],
    },
  ],
}
assert.equal(singlePriceAt(retreatWithLocationPrice, "Enniskillen"), 200)
assert.equal(singlePriceAt(retreatWithLocationPrice, "Donegal Town"), 250)
// The class type's own drop-in offer (for example a fixed price) is used everywhere.
const retreatFixed = { event: { isEvent: true }, singleOffers: [{ id: "retreat", label: "Retreat", description: "", pricingMode: "fixedPrice", fixedPrice: 300, discountPercent: null }] }
assert.equal(singlePriceAt(retreatFixed, "Donegal Town"), 300)
assert.equal(singlePriceAt(retreatFixed, "Enniskillen", "single-drop-in"), 300)

// Strict price rule (second review): the class type's own FIXED per-location price, else its own
// FIXED drop-in offer, else the class price. Discount offers never price an event.
const memberHalfPrice = { id: "member-half", label: "Member -50%", description: "", pricingMode: "discountPercent", fixedPrice: null, discountPercent: 50 }
const classPriceOffer = { id: "plain", label: "Drop-in", description: "", pricingMode: "classPrice", fixedPrice: null, discountPercent: null }
const fixed = (id: string, price: number) => ({ id, label: id, description: "", pricingMode: "fixedPrice", fixedPrice: price, discountPercent: null })
assert.equal(singlePriceAt({ event: { isEvent: true }, singleOffers: [memberHalfPrice, classPriceOffer] }, "Donegal Town"), 250, "a first-listed 50% member offer can't sell a 250 event at 125")
assert.equal(singlePriceAt({ event: { isEvent: true }, singleOffers: [memberHalfPrice] }, "Donegal Town", "member-half"), 250, "not even when the request names the discount offer")
assert.equal(singlePriceAt({ event: { isEvent: true }, singleOffers: [memberHalfPrice, fixed("retreat", 300)] }, "Donegal Town"), 300, "its own fixed-price offer")
assert.equal(
  singlePriceAt({ event: { isEvent: true }, defaultSelection: { mode: "single", offerId: "early" }, singleOffers: [fixed("late", 320), fixed("early", 280)] }, "Donegal Town"),
  280,
  "its chosen fixed offer when it has several"
)
assert.equal(
  singlePriceAt({ event: { isEvent: true }, singleOffers: [fixed("retreat", 300)], locationOverrides: [{ locationName: "Enniskillen", singleOffers: [memberHalfPrice] }] }, "Enniskillen"),
  300,
  "a discount-only location offer falls back to the class type's own fixed price"
)
assert.deepEqual(
  flow.resolveEventPricesByLocation({
    basePrice: 250,
    studioConfig: reformedConfig,
    classOverride: retreatWithLocationPrice,
    locations: [{ id: "d", name: "Donegal Town", currency: "eur" }, { id: "e", name: "Enniskillen", currency: "gbp" }],
  }).map((entry) => [entry.locationName, entry.price, entry.currency]),
  [["Donegal Town", 250, "eur"], ["Enniskillen", 200, "gbp"]]
)
const format = (amount: number, currency: string) => `${currency === "gbp" ? "£" : "€"}${amount.toFixed(2)}`
assert.equal(events.describeEventPrices([{ locationName: "Donegal Town", price: 250, currency: "eur" }], format), "Event price: €250.00 per place")
assert.equal(
  events.describeEventPrices([{ locationName: "Donegal Town", price: 250, currency: "eur" }, { locationName: "Enniskillen", price: 200, currency: "gbp" }], format),
  "Event price per place: €250.00 at Donegal Town · £200.00 at Enniskillen"
)
assert.equal(events.describeEventPrices([], format), null)
// The price customers and staff see (app schedule, staff default amount): events their own price,
// every other class exactly as before (its class price).
assert.equal(flow.classPlacePriceForDisplay({ classType: { price: 250, bookingFlowConfig: retreatWithLocationPrice }, location: { id: "e", name: "Enniskillen" } }), 200)
assert.equal(flow.classPlacePriceForDisplay({ classType: { price: 250, bookingFlowConfig: { event: { isEvent: true }, singleOffers: [memberHalfPrice] } }, location: null }), 250)
assert.equal(flow.classPlacePriceForDisplay({ classType: { price: 34, bookingFlowConfig: { singleOffers: [memberHalfPrice] } }, location: null }), 34, "non-events unchanged")

// A studio with the drop-in option switched off can still sell events (review item 2).
const noDropIns = {
  ...reformedConfig,
  normal: {
    ...reformedConfig.normal,
    enabledModes: ["recurring", "pack"],
    defaultMode: "pack",
    defaultSelection: { mode: "pack", offerId: "pack-5" },
    singleOffers: [],
    locationOverrides: [],
  },
}
const noDropInNormalFlow = flow.resolveClassBookingFlowForLocation({ studioConfig: noDropIns, classOverride: null, locationName: "Donegal Town" })
assert.equal(flow.isBookingTypeAllowed(noDropInNormalFlow, "single"), false, "(normal classes: no drop-in, as the studio set)")
const noDropInEventFlow = flow.resolveClassBookingFlowForLocation({ studioConfig: noDropIns, classOverride: retreat, locationName: "Donegal Town" })
assert.equal(flow.isBookingTypeAllowed(noDropInEventFlow, "single"), true, "events are always bookable at their own price")
assert.equal(flow.calculateBookingFlowPrice({ basePrice: 70, bookingType: "single", flow: noDropInEventFlow }), 70)

// ---------------------------------------------------------------------------------------------
// 1c. The events list output (the events box and Upcoming events).
const listed = publicEvents.buildPublicEvent({
  studio: {
    timezone: null,
    country: "IE",
    stripeCurrency: "eur",
    bookingFlowConfig: reformedConfig,
    stripeAccounts: [
      { locationId: "enniskillen", currency: "gbp", disabledAt: null, status: "ACTIVE" },
      { locationId: "enniskillen", currency: "eur", disabledAt: null, status: "ACTIVE" },
    ],
  },
  classType: { id: "ct_retreat", name: "Winter Retreat", description: null, duration: 120, price: 250, bookingFlowConfig: retreat },
  session: {
    id: "class_1",
    startTime: new Date("2026-12-06T19:00:00Z"),
    endTime: new Date("2026-12-06T21:00:00Z"),
    timezone: null,
    capacity: 12,
    placesTaken: 9,
    waitlistCount: 0,
    location: { id: "enniskillen", name: "Enniskillen", address: null, city: "Enniskillen", timezone: null },
    teacher: { id: "t1", user: { firstName: "Aoife", lastName: "Byrne" } },
  },
  presentation: { hideTeacherNames: false, hiddenTeacherIds: [] },
})
assert.equal(listed.price, 250, "the list shows the event's own price, not the location's £17 drop-in")
assert.equal(listed.currency, "gbp", "the first active payment account for the location, as checkout picks it")
assert.equal(listed.timezone, "Europe/Dublin", "an empty studio time zone falls back to the country, never UTC")
assert.equal(listed.spotsLeft, 3)
assert.equal(listed.isFull, false)
const full = publicEvents.buildPublicEvent({
  studio: { timezone: "Europe/Dublin", country: "IE", stripeCurrency: "eur", bookingFlowConfig: reformedConfig, stripeAccounts: [] },
  classType: { id: "ct_retreat", name: "Winter Retreat", description: null, duration: 120, price: 250, bookingFlowConfig: retreatWithLocationPrice },
  session: {
    id: "class_2",
    startTime: new Date("2026-07-06T18:00:00Z"),
    endTime: new Date("2026-07-06T20:00:00Z"),
    timezone: null,
    capacity: 10,
    placesTaken: 11,
    waitlistCount: 2,
    location: { id: "donegal", name: "Enniskillen", address: null, city: "Enniskillen", timezone: "Europe/London" },
    teacher: { id: "t1", user: { firstName: "Aoife", lastName: "Byrne" } },
  },
  presentation: { hideTeacherNames: false, hiddenTeacherIds: [] },
})
assert.deepEqual([full.price, full.currency, full.timezone, full.spotsLeft, full.isFull, full.canJoinWaitlist], [200, "gbp", "Europe/London", 0, true, true])

// ---------------------------------------------------------------------------------------------
// 2. What an event can be booked with.
const event = { isEvent: true, showOnBookingPage: false, creditsCanPay: false }
const eventWithCredits = { ...event, creditsCanPay: true }
const normal = events.NOT_AN_EVENT
const request = (overrides: Partial<import("../../src/lib/class-event-settings").EventBookingRequest> = {}) => ({
  bookingType: "single",
  useCredit: false,
  creditGrantId: null,
  futureMembershipPlanId: null,
  addPerson: false,
  ...overrides,
})
const rule = (list: import("../../src/lib/class-event-settings").ClassEventSettings[], overrides = {}) =>
  events.eventBookingRuleError({ events: list, request: request(overrides) })

assert.equal(rule([normal], { bookingType: "pack", useCredit: true }), null, "normal classes are unchanged")
assert.equal(rule([event]), null, "the event's own drop-in price")
assert.equal(rule([event], { bookingType: null }), null, "no booking type means drop-in")
assert.equal(rule([event, event]), null, "several events (or places) at once")
assert.equal(rule([event], { addPerson: true }), null, "adding a person is fine")
for (const bookingType of ["intro", "pack", "recurring"]) {
  assert.equal(rule([event], { bookingType }), events.EVENT_SINGLE_PRICE_ONLY_MESSAGE, `no ${bookingType} for events`)
  assert.equal(rule([eventWithCredits], { bookingType }), events.EVENT_SINGLE_PRICE_ONLY_MESSAGE, `no ${bookingType} even when credits may pay`)
}
assert.equal(rule([event], { useCredit: true }), events.EVENT_NO_CREDITS_MESSAGE)
assert.equal(rule([event], { creditGrantId: "grant_1" }), events.EVENT_NO_CREDITS_MESSAGE, "a chosen balance (gift, pack or membership) is a credit")
assert.equal(rule([event], { futureMembershipPlanId: "plan_1" }), events.EVENT_NO_CREDITS_MESSAGE, "next period's membership credit is a credit")
assert.equal(rule([event], { futureMembershipPlanId: "  " }), null)
assert.equal(rule([eventWithCredits], { useCredit: true, creditGrantId: "grant_1" }), null, "credits when the event allows them")
assert.equal(rule([eventWithCredits, event], { useCredit: true }), events.EVENT_NO_CREDITS_MESSAGE, "every event in the basket must allow credits")
assert.equal(rule([event, normal]), events.EVENT_BOOKED_ALONE_MESSAGE, "events are booked on their own")

assert.equal(events.creditsMayPayFor([normal]), true)
assert.equal(events.creditsMayPayFor([event]), false)
assert.equal(events.creditsMayPayFor([eventWithCredits, normal]), true)

// ---------------------------------------------------------------------------------------------
// 3. Booking window and visibility.
assert.equal(events.skipsBookingWindow([event]), true, "events can be booked as far ahead as they're scheduled")
assert.equal(events.skipsBookingWindow([event, normal]), false)
assert.equal(events.skipsBookingWindow([]), false)
assert.equal(events.isHiddenFromNormalBooking({ event: { isEvent: true } }), true, "not ticked: kept off the booking page, timetable and app")
assert.equal(events.isHiddenFromNormalBooking({ event: { isEvent: true, showOnBookingPage: true } }), false)
assert.equal(events.isHiddenFromNormalBooking(null), false)
assert.ok(events.EVENTS_LOOKAHEAD_DAYS >= 365, "about 12 months of events")

// The event checkout and the events box name the event, never "Drop-in Class" (coordinator, 26 Sep).
assert.equal(events.eventPriceLine("€70.00"), "Event · €70.00 per place")
const planSelector = read("src/components/booking/booking-plan-selector.tsx")
assert.match(planSelector, /: showAsEvent\n\s+\? \(eventName as string\)/)
assert.match(planSelector, /: showAsEvent\n\s+\? eventPriceLine\(formatPrice\(selectedSinglePrice\)\)/)
assert.match(read("src/components/booking/booking-checkout-panel.tsx"), /eventName=\{eventName\}/)
assert.match(read("src/components/booking/booking-events-list.tsx"), /eventPriceLine\(formatCurrency\(event\.price, event\.currency\)\)/)

// ---------------------------------------------------------------------------------------------
// 4. Events box code.
assert.equal(embed.buildEventsEmbedUrl({ baseUrl: "https://thecurrent.app", subdomain: "riverflow" }), "https://thecurrent.app/riverflow/embed/events")
assert.equal(
  embed.buildEventsEmbedUrl({ baseUrl: "https://thecurrent.app", subdomain: "riverflow", classSessionId: "class_12345678", fontKey: "dm-sans" }),
  "https://thecurrent.app/riverflow/embed/events?classSessionId=class_12345678&font=dm-sans"
)
assert.equal(embed.buildEventsEmbedUrl({ baseUrl: "https://x.test", subdomain: "s", fontKey: "inter" }), "https://x.test/s/embed/events", "the default font adds nothing")
const oneEventCode = embed.buildEventsEmbedCode({ baseUrl: "https://thecurrent.app", subdomain: "riverflow", classSessionId: "class_12345678" })
assert.match(oneEventCode, /id="sf-events-embed-riverflow-12345678"/, "one event's box has its own id, so two boxes can share a page")
assert.match(oneEventCode, /background:transparent !important/)
assert.match(oneEventCode, /data\.type !== "sf-booking-embed-resize" \|\| event\.source !== iframe\.contentWindow/, "each box only resizes to its own messages")
assert.match(oneEventCode, /allow="payment"/)

// ---------------------------------------------------------------------------------------------
// 5. One-tick terms and waiver.
assert.equal(waiver.waiverSignatureFromAccount({ firstName: " Aoife ", lastName: "Byrne" }), "Aoife Byrne")
assert.equal(waiver.waiverSignatureFromAccount({ firstName: "Aoife", lastName: null, email: "a@example.com" }), "Aoife")
assert.equal(waiver.waiverSignatureFromAccount({ firstName: "", lastName: "", email: "aoife@example.com" }), "aoife@example.com")
assert.equal(waiver.waiverSignatureFromAccount({}), "Customer")
assert.deepEqual(waiver.parseWaiverAcceptanceInput({ accepted: true, templateId: "t1", versionHash: "h1" }), { templateId: "t1", versionHash: "h1" }, "no typed name needed")
assert.equal(waiver.parseWaiverAcceptanceInput({ accepted: false, templateId: "t1", versionHash: "h1" }), null)
assert.equal(waiver.parseWaiverAcceptanceInput({ accepted: true, versionHash: "h1" }), null, "the wording shown must be named")

const panel = read("src/components/booking/booking-waiver-panel.tsx")
assert.match(panel, /I agree to the/)
assert.match(panel, /Terms &amp; Conditions and Waiver|Terms & Conditions and Waiver/)
assert.match(panel, /<DialogTitle/, "the underlined words open the full wording")
assert.match(panel, /Close/)
assert.doesNotMatch(panel, /Type your full name/, "no typed name any more")
assert.match(panel, /templateId: waiver\.templateId,\n\s+versionHash: waiver\.versionHash,/, "the exact wording shown is still sent")

const waiverRoute = read("src/app/api/booking/[subdomain]/waiver/route.ts")
assert.match(waiverRoute, /signatureName: waiverSignatureFromAccount\(resolved\.client\)/)
assert.match(waiverRoute, /code: "WAIVER_CHANGED"[\s\S]{0,120}status: 409/, "changed wording is still refused")
const registerRoute = read("src/app/api/booking/[subdomain]/register/route.ts")
assert.match(registerRoute, /signatureName: waiverSignatureFromAccount\(\{ firstName: parsedFirstName, lastName: parsedLastName, email: parsedEmail \}\)/, "sign-up signs with the name on the form")
assert.match(registerRoute, /Please tick the box to agree to the Terms & Conditions and Waiver/)

// ---------------------------------------------------------------------------------------------
// Wiring: every route and page carries the event rules.
const bookRoute = read("src/app/api/booking/[subdomain]/book/route.ts")
const paymentRoute = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
for (const [name, source] of [["book", bookRoute], ["create-payment-intent", paymentRoute]] as const) {
  assert.match(source, /eventBookingRuleError\(/, `${name} applies the event rules`)
  assert.match(source, /!skipsBookingWindow\(sessionEvents\)/, `${name} lets events be booked beyond the window`)
}
const earlyRule = paymentRoute.indexOf("const requestedEventRuleError = eventBookingRuleError(")
assert.ok(earlyRule > 0 && earlyRule < paymentRoute.indexOf("This studio has not set up payments yet"), "event rules are checked before any payment set-up")
assert.match(paymentRoute, /!decoded \|\| !creditsMayPayFor\(sessionEvents\) \|\|/, "existing credits are never used for an event that doesn't allow them")
assert.match(read("src/app/api/booking/[subdomain]/waitlist/route.ts"), /!isEventClass && !isInstantWithinAdvanceBookingWindow/)
for (const route of ["src/app/api/mobile/schedule/book/route.ts", "src/app/api/mobile/schedule/book-seats/route.ts"]) {
  assert.match(read(route), /classEventSettingsFromConfig\([\s\S]{0,80}\)\.isEvent\) \{[\s\S]{0,400}requiresWebCheckout: true/, `${route} sends events to the web event checkout`)
}
const mobileSchedule = read("src/app/api/mobile/schedule/route.ts")
// Hidden events are left out inside the queries, so a busy day's row limit is spent on real classes.
assert.match(mobileSchedule, /const hiddenEventClassTypeIds = await loadHiddenEventClassTypeIds\(studio\.id\)/)
assert.match(mobileSchedule, /\.\.\.\(hiddenEventClassTypeIds\.length > 0 \? \{ classTypeId: \{ notIn: hiddenEventClassTypeIds \} \} : \{\}\),\n\s+\},\n\s+include:/, "the app schedule follows the booking page tick in its query")
assert.match(mobileSchedule, /return applyEventToMobileBookingAction\(\{/, "event wording and actions in the app (see mobile-event-booking-action.ts)")
assert.match(read("src/lib/mobile-event-booking-action.ts"), /"Events are booked at their own price on the booking page\."/)
assert.match(mobileSchedule, /const creditsBlocked = event\.isEvent && !event\.creditsCanPay/)
assert.match(mobileSchedule, /providerCheckoutConfigured: !event\.isEvent &&/)
assert.match(read("src/app/api/mobile/schedule/[sessionId]/route.ts"), /clientCredits: creditsBlocked \? 0 : clientCredits/)
const slotsRoute = read("src/app/api/booking/[subdomain]/slots/route.ts")
assert.match(slotsRoute, /const hiddenEventClassTypeIds = classSessionId \? \[\] : await loadHiddenEventClassTypeIds\(studio\.id\)/, "a copied link still opens a hidden event")
assert.match(slotsRoute, /listHiddenClassTypeIds\.length > 0 && !classTypeId\n\s+\? \{ classTypeId: \{ notIn: listHiddenClassTypeIds \} \}/)
assert.doesNotMatch(slotsRoute, /isHiddenFromNormalBooking/, "no filtering after the row limit")
assert.match(read("src/lib/class-event-visibility.ts"), /isHiddenFromNormalBooking\(classType\.bookingFlowConfig\)/)
assert.match(read("src/app/api/booking/[subdomain]/data/route.ts"), /!isHiddenFromNormalBooking\(classType\.bookingFlowConfig\)/)
assert.match(read("src/lib/standard-credit-price.ts"), /!classEventSettingsFromConfig\(classType\.bookingFlowConfig\)\.isEvent/, "events never set the price of a class credit")

const eventsRoute = read("src/app/api/booking/[subdomain]/events/route.ts")
assert.match(eventsRoute, /\.\.\.NOT_CANCELLED_BY_STUDIO/, "cancelled events are left out")
assert.match(eventsRoute, /startTime: \{ gte: now, lte: until \}/, "past events are left out")
assert.match(eventsRoute, /event\.isEvent && \(scope === "all" \|\| event\.showOnBookingPage\)/)

for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  const source = read(page)
  for (const hook of [
    'scope="booking-page"',
    "const eventCheckout =",
    'if (eventCheckout && bookingType !== "single") setBookingType("single")',
    ": extraPlaceMode || eventCheckout",
    "eventCreditsAllowed &&",
    'heading={eventCheckout && step === "checkout" ? "Book this event" :',
    "Terms &amp; Conditions and Waiver",
    "eventName={eventCheckout ? selectedClass?.name : null}",
  ]) {
    assert.ok(source.includes(hook), `${page} includes ${hook}`)
  }
}
const eventsBox = read("src/app/(booking)/[subdomain]/embed/events/page.tsx")
assert.match(eventsBox, /startEmbedAutoResize\(\)/)
assert.match(eventsBox, /from: "events"/, "Book continues inside the box")
assert.match(eventsBox, /searchParams\.get\("classSessionId"\)/)

for (const page of ["src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx", "src/app/demo/classes/[classTypeId]/page.tsx"]) {
  assert.match(read(page), /<ClassEventSettingsFields/, `${page} shows the three ticks`)
}
const ticks = read("src/components/studio/class-event-settings-fields.tsx")
for (const label of ["This is an event", "Also show on your booking page", "Class credits can pay for this event"]) {
  assert.ok(ticks.includes(label), `tick: ${label}`)
}
for (const page of ["src/app/(dashboard)/studio/schedule/[classId]/page.tsx", "src/app/demo/schedule/[classId]/page.tsx"]) {
  const source = read(page)
  assert.match(source, /Copy website code/, `${page} has Copy website code`)
  assert.match(source, /buildEventsEmbedCode\(/)
}
assert.match(read("src/app/(dashboard)/studio/booking-flow/page.tsx"), /title: "Events box", about: "All your events, for your website's events page\."/)
assert.match(read("src/app/(dashboard)/studio/settings/page.tsx"), /Events Box Embed Code/)

// ---------------------------------------------------------------------------------------------
// Review fixes (coordinator, 26 Sep).
// Waiver record says the name wasn't typed, inside the hashed evidence (version 2).
const waiverSource = read("src/lib/studio-waiver.ts")
assert.equal(waiver.WAIVER_SIGNATURE_METHOD, "ACCOUNT_NAME_TICK")
assert.match(waiverSource, /version: 2,\n\s+source: input\.source,/)
assert.match(waiverSource, /signatureName: input\.signatureName,\n\s+signatureMethod: WAIVER_SIGNATURE_METHOD,/)
assert.match(read("src/lib/form-evidence.ts"), /Signature method: ticked to agree; name taken from the customer's account \(not typed\)/)
// Accessibility: the whole sentence names the tick box; the inline wording takes focus.
assert.match(panel, /aria-labelledby=\{sentenceId\}/)
assert.match(panel, /<span id=\{sentenceId\}>/)
assert.match(panel, /aria-expanded=\{embedded \? open : undefined\}/)
assert.match(panel, /role="region"/)
assert.match(panel, /if \(open\) inlinePanelRef\.current\?\.focus\(\)/)
// Staff can't pay for an event with a credit unless the event allows it.
const staffBooking = read("src/lib/staff-class-booking.ts")
assert.match(staffBooking, /if \(mode === "existing_credit" && eventSettings\.isEvent && !eventSettings\.creditsCanPay\) \{\n\s+return \{ kind: "EVENT_NO_CREDITS" \}/)
assert.match(staffBooking, /EVENT_NO_CREDITS: 400,/)
// Back from a linked class doesn't reopen it; the events box returns to its list after booking.
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  const source = read(page)
  assert.match(source, /if \(dismissedUrlClassSessionIdRef\.current === classSessionIdFromUrl\) return/, `${page} doesn't reopen a class the customer left`)
  assert.match(source, /if \(step === "checkout" && \(bookingView === "schedule" \|\| eventCheckout\)\) \{\n\s+forgetLinkedClassSession\(\)/)
}
assert.match(read("src/app/(booking)/[subdomain]/embed/page.tsx"), /if \(cameFromEventsBox\) return backToEventsBox\(\)/)
// The events box fits its content (no 720px floor) and each Book button names its event and date.
assert.doesNotMatch(oneEventCode, /min-height/)
assert.match(oneEventCode, /if \(height > 0\) setFrameHeight\(Math\.max\(160, Math\.ceil\(height\)\)\)/)
assert.match(read("src/components/booking/booking-events-list.tsx"), /aria-label=\{event\.isFull \? `Join the waitlist for \$\{event\.classType\.name\}, \$\{whenLabel\}` : `Book \$\{event\.classType\.name\}, \$\{whenLabel\}`\}/)
assert.doesNotMatch(read("src/components/booking/booking-events-list.tsx"), /"UTC"/, "the list never falls back to UTC")
// Demo: the class page knows it's an event, so "Copy website code" shows there too.
assert.match(read("src/app/api/demo/schedule/[classId]/route.ts"), /isEvent: classEventSettingsFromConfig\(classSession\.classType\.bookingFlowConfig\)\.isEvent/)
// Checkout and the events list use the same currency rule.
assert.match(paymentRoute, /locationPaymentAccountCurrency\(studio\.stripeAccounts, classSession\.location\.id\)/)

// Second review (26 Sep).
// The older hosted checkout charges the plain class price, so it sends events to the booking page.
const legacyCheckout = read("src/app/api/booking/[subdomain]/checkout/route.ts")
const legacyEventGuard = legacyCheckout.indexOf("if (classEventSettingsFromConfig(classSession.classType.bookingFlowConfig).isEvent) {")
assert.ok(legacyEventGuard > 0 && legacyEventGuard < legacyCheckout.indexOf("toMinorCurrencyAmount(classSession.classType.price"), "events are refused before any price is set")
assert.match(legacyCheckout, /code: "EVENT_CHECKOUT_REQUIRED"/)
// Buying credits never takes its price from an event.
const creditPurchase = read("src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts")
assert.match(creditPurchase, /requestedClassType && !classEventSettingsFromConfig\(requestedClassType\.bookingFlowConfig\)\.isEvent/)
assert.match(creditPurchase, /code: "EVENT_NOT_A_CREDIT"/)
assert.doesNotMatch(creditPurchase, /\)\) \|\| requestedClassType\n/, "no fallback to the requested (possibly event) class type")
// Event prices shown in the app and as the staff default.
const mobileDetail = read("src/app/api/mobile/schedule/[sessionId]/route.ts")
assert.equal((mobileSchedule.match(/classPlacePriceForDisplay\(\{ classType: session\.classType, location: session\.location \}\)/g) || []).length, 4)
assert.equal((mobileDetail.match(/classPlacePriceForDisplay\(\{ classType: session\.classType, location: session\.location \}\)/g) || []).length, 2)
assert.doesNotMatch(mobileSchedule, /price: session\.classType\.price/)
assert.equal((staffBooking.match(/classPlacePriceForDisplay\(\{ classType: classSession\.classType, location: classSession\.location \}\)/g) || []).length, 2)
// The class type page shows the event price next to the ticks.
for (const page of ["src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx", "src/app/demo/classes/[classTypeId]/page.tsx"]) {
  assert.match(read(page), /<ClassEventSettingsFields value=\{eventSettings\} onChange=\{setEventSettings\} prices=\{eventPrices\} \/>/, `${page} shows the event price`)
}
// The browser's own Back leaves a linked checkout too.
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  assert.match(read(page), /if \(!previous \|\| classSessionIdFromUrl \|\| selectedSlot\?\.id !== previous \|\| step !== "checkout"\) return/, `${page} handles the browser's Back`)
}
// The hidden-events list is remembered briefly per studio and forgotten when a class type is saved.
assert.match(read("src/lib/class-event-visibility.ts"), /const HIDDEN_EVENTS_CACHE_MS = 30_000/)
assert.match(read("src/app/api/studio/class-types/[classTypeId]/route.ts"), /forgetHiddenEventClassTypeIds\(session\.user\.studioId\)/)

// Offer links (#269) never show or sell events (review item 5).
const offerView = {
  id: "offer_1",
  name: "Welcome offer",
  description: null,
  credits: 1,
  validityDays: null,
  classTypeIds: [] as string[],
  prices: [{ locationId: "loc_1", amountMinor: 1000, currency: "eur" }],
}
const offerStudio = offerFlow.applySpecialOfferToStudioData(
  {
    locations: [{ id: "loc_1" }],
    classTypes: [
      { id: "ct_reformer", bookingFlowConfig: null },
      { id: "ct_retreat_shown", bookingFlowConfig: { event: { isEvent: true, showOnBookingPage: true } } },
      { id: "ct_retreat_hidden", bookingFlowConfig: { event: { isEvent: true } } },
    ],
  },
  offerView
)
assert.deepEqual(offerStudio.classTypes.map((classType) => classType.id), ["ct_reformer"], "offer links drop events before the class settings are stripped")
assert.equal(
  offerFlow.applySpecialOfferToStudioData(
    { locations: [{ id: "loc_1" }], classTypes: [{ id: "ct_retreat_shown", bookingFlowConfig: { event: { isEvent: true, showOnBookingPage: true } } }] },
    { ...offerView, classTypeIds: ["ct_retreat_shown"] }
  ).classTypes.length,
  0,
  "even an offer that names an event's class type doesn't sell it"
)
const offerSlots = offerFlow.filterSpecialOfferSlots<{ id: string; location: { id: string }; classType: { id: string; bookingFlowConfig?: unknown } }>(
  [
    { id: "s_reformer", location: { id: "loc_1" }, classType: { id: "ct_reformer", bookingFlowConfig: null } },
    { id: "s_retreat", location: { id: "loc_1" }, classType: { id: "ct_retreat_shown", bookingFlowConfig: { event: { isEvent: true, showOnBookingPage: true } } } },
  ],
  offerView
)
assert.deepEqual(offerSlots.map((slot) => slot.id), ["s_reformer"], "events never appear on an offer timetable")
assert.equal(offerSlots[0].classType.bookingFlowConfig, undefined, "(class settings still stripped for the offer)")
const bookPageSource = read("src/app/(booking)/[subdomain]/book/page.tsx")
assert.match(bookPageSource, /\{step === "location" && !offerTokenFromUrl \? \(\n\s+<div className="mb-6">\n\s+<BookingEventsList/, "no Upcoming events on an offer link")
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  assert.match(read(page), /url\.searchParams\.delete\("offer"\)\n\s+url\.searchParams\.set\("classSessionId", eventId\)/, `${page} never carries an offer into an event`)
}

console.log("PASS: booking review round (event ticks, event-only checkout, events box, visibility, one-tick waiver)")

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
  flow.resolveClassBookingFlow({ studioConfig: null, classOverride: { event: { isEvent: true } } }),
  flow.resolveClassBookingFlow({ studioConfig: null, classOverride: null }),
  "an event with no price override uses the studio's own booking flow (drop-in = class price)"
)
assert.equal(flow.parseClassBookingFlowOverride({ event: { isEvent: false } })?.event ?? null, null)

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
assert.match(mobileSchedule, /!isHiddenFromNormalBooking\(session\.classType\.bookingFlowConfig\)/, "the app schedule follows the booking page tick")
assert.match(mobileSchedule, /const creditsBlocked = event\.isEvent && !event\.creditsCanPay/)
assert.match(mobileSchedule, /providerCheckoutConfigured: !event\.isEvent &&/)
assert.match(read("src/app/api/mobile/schedule/[sessionId]/route.ts"), /clientCredits: creditsBlocked \? 0 : clientCredits/)
assert.match(read("src/app/api/booking/[subdomain]/slots/route.ts"), /sessions\.filter\(\(session\) => !isHiddenFromNormalBooking\(session\.classType\.bookingFlowConfig\)\)/)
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
    'heading={eventCheckout && step === "checkout" ? "Book this event" : undefined}',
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
assert.match(read("src/app/(dashboard)/studio/booking-flow/page.tsx"), /Events box \(all events, for your website's events page\)/)
assert.match(read("src/app/(dashboard)/studio/settings/page.tsx"), /Events Box Embed Code/)

console.log("PASS: booking review round (event ticks, event-only checkout, events box, visibility, one-tick waiver)")

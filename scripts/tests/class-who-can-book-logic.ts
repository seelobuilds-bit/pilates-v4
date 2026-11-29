import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// balance push (29 Nov 2026): the "Who can book and how" panel on a class type. Two small class
// switches ("the welcome offer can't be bought with this class", "new customers only"), both off
// for every class until a studio turns one on. These checks pin: a class without a switch behaves
// exactly as before; the welcome-offer switch holds at every location; the new-customers check runs
// before payment only; and what the class form saves.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  return originalResolveFilename.call(this, request.startsWith("@/") ? join(root, "src", request.slice(2)) : request, parent, isMain, options)
}
/* eslint-disable @typescript-eslint/no-require-imports */
const rules = require("../../src/lib/class-access-rules") as typeof import("../../src/lib/class-access-rules")
const check = require("../../src/lib/class-access-check") as typeof import("../../src/lib/class-access-check")
const panel = require("../../src/lib/class-who-can-book") as typeof import("../../src/lib/class-who-can-book")
const flowConfig = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
/* eslint-enable @typescript-eslint/no-require-imports */

// --- The stored switches ----------------------------------------------------------------------
assert.deepEqual(rules.classAccessRulesFromConfig(null), { noIntroOffer: false, newCustomersOnly: false })
assert.deepEqual(rules.classAccessRulesFromConfig({ event: { isEvent: true } }), { noIntroOffer: false, newCustomersOnly: false })
assert.deepEqual(rules.classAccessRulesFromConfig({ access: { noIntroOffer: true } }), { noIntroOffer: true, newCustomersOnly: false })
assert.deepEqual(rules.classAccessRulesFromConfig(JSON.stringify({ access: { newCustomersOnly: true } })), { noIntroOffer: false, newCustomersOnly: true })
// Only a real "true" switches one on.
assert.deepEqual(rules.classAccessRulesFromConfig({ access: { noIntroOffer: "yes", newCustomersOnly: 1 } }), { noIntroOffer: false, newCustomersOnly: false })
assert.equal(rules.serializeClassAccessRules({ noIntroOffer: false, newCustomersOnly: false }), null)
assert.deepEqual(rules.serializeClassAccessRules({ noIntroOffer: true, newCustomersOnly: false }), { noIntroOffer: true })
assert.deepEqual(rules.serializeClassAccessRules({ noIntroOffer: true, newCustomersOnly: true }), { noIntroOffer: true, newCustomersOnly: true })

// Saving a class keeps the switches, drops anything unknown, and a class with nothing set is null as before.
assert.equal(flowConfig.sanitizeClassBookingFlowOverrideInput(null), null)
assert.equal(flowConfig.sanitizeClassBookingFlowOverrideInput({ access: { noIntroOffer: false } }), null)
const savedAccessOnly = flowConfig.sanitizeClassBookingFlowOverrideInput({ access: { noIntroOffer: true, somethingElse: true } })
assert.deepEqual(savedAccessOnly?.access, { noIntroOffer: true })
assert.equal(savedAccessOnly?.event, null)
// The switches aren't "own prices": the class still follows the studio's products.
assert.equal(flowConfig.classBookingFlowOverrideHasPricing(flowConfig.parseClassBookingFlowOverride({ access: { noIntroOffer: true, newCustomersOnly: true } })), false)

// --- "The welcome offer can't be bought with this class" ----------------------------------------
const intro = { id: "intro-1", label: "Intro Offer", description: "3 classes", packSize: 3, discountPercent: 0, fixedPrice: 45, expiresAfterDays: 30 }
const single = { id: "single-drop-in", label: "Single Session", description: "", pricingMode: "classPrice" as const, fixedPrice: null, discountPercent: null }
const pack = { id: "pack-10", label: "10 Class Pack", description: "", packSize: 10, discountPercent: 0, autoRenewEnabled: false, fixedPrice: 150, expiresAfterDays: 90 }
const member = { id: "sub-8", label: "8 a month", description: "", billingInterval: "month" as const, intervalCount: 1, creditsPerInterval: 8, discountPercent: 0, fixedPrice: 110 }
// Shaped like Reformed: every location has its own full copy with its own list of what's on sale.
const studioConfig = {
  normal: {
    enabledModes: ["intro", "single", "recurring", "pack"],
    defaultSelection: { mode: "intro", offerId: "intro-1" },
    introOffers: [intro],
    singleOffers: [single],
    subscriptionOffers: [member],
    packOffers: [pack],
    locationOverrides: [
      {
        locationId: "donegal",
        locationName: "Donegal Town",
        enabledModes: ["intro", "single", "recurring", "pack"],
        defaultSelection: { mode: "intro", offerId: "intro-1" },
        introOffers: [{ ...intro, fixedPrice: 60 }],
        singleOffers: [{ ...single, pricingMode: "fixedPrice", fixedPrice: 21 }],
        subscriptionOffers: [member],
        packOffers: [{ ...pack, fixedPrice: 180 }],
      },
      { locationName: "Enniskillen", introOffers: [{ ...intro, fixedPrice: 50 }] },
    ],
  },
}
const places = [
  { locationId: "donegal", locationName: "Donegal Town" },
  { locationId: "enniskillen", locationName: "Enniskillen" },
  { locationId: "nowhere", locationName: "A location with no prices of its own" },
]
const resolve = (classOverride: unknown, place: (typeof places)[number]) =>
  flowConfig.resolveClassBookingFlowForLocation({ studioConfig, classOverride, ...place })

for (const place of places) {
  const usual = resolve(null, place)
  // A class with nothing set, with only event ticks off, or with both switches off, resolves to
  // exactly what it always did.
  for (const unchanged of [undefined, {}, { access: null }, { access: {} }, { access: { noIntroOffer: false, newCustomersOnly: false } }, { event: null }]) {
    assert.deepEqual(resolve(unchanged, place), usual, `${place.locationName}: a class without the switch is unchanged`)
  }
  assert.ok(usual.enabledModes.includes("intro"), `${place.locationName}: the welcome offer is normally on sale`)
  // "New customers only" never changes what is sold or what it costs.
  assert.deepEqual(resolve({ access: { newCustomersOnly: true } }, place), usual)

  const withoutWelcome = resolve({ access: { noIntroOffer: true } }, place)
  assert.ok(!withoutWelcome.enabledModes.includes("intro"), `${place.locationName}: the switch takes the welcome offer away`)
  assert.deepEqual(withoutWelcome.introOffers, [])
  assert.equal(flowConfig.isBookingTypeAllowed(withoutWelcome, "intro"), false, "the payment routes refuse it")
  // Everything else about the class is untouched: the other ways to buy and every price.
  assert.deepEqual([...withoutWelcome.enabledModes].sort(), usual.enabledModes.filter((mode) => mode !== "intro").sort())
  assert.deepEqual(withoutWelcome.singleOffers, usual.singleOffers)
  assert.deepEqual(withoutWelcome.packOffers, usual.packOffers)
  assert.deepEqual(withoutWelcome.subscriptionOffers, usual.subscriptionOffers)
  for (const bookingType of ["single", "pack", "recurring"] as const) {
    assert.equal(
      flowConfig.calculateBookingFlowPrice({ basePrice: 20, bookingType, flow: withoutWelcome }),
      flowConfig.calculateBookingFlowPrice({ basePrice: 20, bookingType, flow: usual }),
      `${place.locationName}: ${bookingType} costs the same`
    )
  }
  // The option picked first moves off the welcome offer, onto something that is on sale.
  assert.notEqual(withoutWelcome.defaultSelection.mode, "intro")
  assert.ok(withoutWelcome.enabledModes.includes(withoutWelcome.defaultSelection.mode))
}
// The old way (a class's own list of what's on sale) is quietly undone by a location's own copy.
// That is why the switch is applied after location prices, and it is not changed here.
assert.ok(resolve({ enabledModes: ["single", "pack"] }, places[0]).enabledModes.includes("intro"), "old behaviour, left as it is")
assert.ok(!resolve({ enabledModes: ["single", "pack"], access: { noIntroOffer: true } }, places[0]).enabledModes.includes("intro"))
// Without a location (reports, groups) the switch holds too.
assert.ok(!flowConfig.resolveClassBookingFlow({ studioConfig, classOverride: { access: { noIntroOffer: true } } }).enabledModes.includes("intro"))
assert.deepEqual(flowConfig.resolveClassBookingFlow({ studioConfig, classOverride: { access: {} } }), flowConfig.resolveClassBookingFlow({ studioConfig, classOverride: null }))
// A class that only sold the welcome offer falls back to a single class, so it can still be booked.
const introOnly = resolve({ enabledModes: ["intro"], locationOverrides: [{ locationId: "x", singleOffers: [single] }], access: { noIntroOffer: true } }, places[2])
assert.deepEqual(introOnly.enabledModes, ["single"])
// A studio with the welcome offer off: the switch changes nothing at all.
const studioNoIntro = { normal: { ...studioConfig.normal, enabledModes: ["single", "pack"], defaultSelection: { mode: "single", offerId: "single-drop-in" }, locationOverrides: [] } }
assert.deepEqual(
  flowConfig.resolveClassBookingFlowForLocation({ studioConfig: studioNoIntro, classOverride: { access: { noIntroOffer: true } }, ...places[2] }),
  flowConfig.resolveClassBookingFlowForLocation({ studioConfig: studioNoIntro, classOverride: null, ...places[2] })
)
// Events are sold on their own already; the switches don't change an event's price or options.
const eventClass = { event: { isEvent: true, showOnBookingPage: false, creditsCanPay: false } }
assert.deepEqual(resolve({ ...eventClass, access: { noIntroOffer: true, newCustomersOnly: true } }, places[0]), resolve(eventClass, places[0]))

// --- "New customers only" ------------------------------------------------------------------------
type BookingQuery = { where: { studioId: string; clientId: string; status: { not: string }; classSessionId: { notIn: string[] } } }
function fakeTx(earlierBooking: boolean) {
  const queries: BookingQuery[] = []
  return {
    queries,
    tx: {
      booking: {
        findFirst: async (query: BookingQuery) => {
          queries.push(query)
          return earlierBooking ? { id: "booking-1" } : null
        },
      },
    } as unknown as Parameters<typeof check.newCustomersOnlyRuleError>[0],
  }
}
const taster = { classSessionId: "session-taster", classType: { name: "Taster Class", bookingFlowConfig: { access: { newCustomersOnly: true } } } }
const reformer = { classSessionId: "session-reformer", classType: { name: "Reformer", bookingFlowConfig: null } }

async function newCustomerChecks() {
  // A class without the switch never asks the database: no cost and no change for anyone not using it.
  const untouched = fakeTx(true)
  assert.equal(await check.newCustomersOnlyRuleError(untouched.tx, { studioId: "s", clientId: "c", classes: [reformer] }), null)
  assert.equal(untouched.queries.length, 0)

  // A new customer may book it.
  const fresh = fakeTx(false)
  assert.equal(await check.newCustomersOnlyRuleError(fresh.tx, { studioId: "s", clientId: "c", classes: [taster] }), null)
  // The question asked: any booking that isn't cancelled, other than a place in the classes being booked now
  // (so a retried payment, or adding a friend to the class just booked, isn't refused).
  assert.deepEqual(fresh.queries[0].where, { studioId: "s", clientId: "c", status: { not: "CANCELLED" }, classSessionId: { notIn: ["session-taster"] } })

  // Someone who has booked before is refused, with a plain reason.
  const returning = fakeTx(true)
  const message = await check.newCustomersOnlyRuleError(returning.tx, { studioId: "s", clientId: "c", classes: [reformer, taster] })
  assert.equal(message, "Taster Class is for new customers only, so it can't be booked once you've been to a class with us. Please choose another class.")
  assert.deepEqual(returning.queries[0].where.classSessionId, { notIn: ["session-reformer", "session-taster"] })
  assert.equal(rules.newCustomersOnlyMessage(null).startsWith("This class is for new customers only"), true)
}

// Where the check runs: the three places a customer books before any payment. Never where a payment
// that has gone through is settled, and never for staff, who can add anyone.
for (const route of [
  "src/app/api/booking/[subdomain]/book/route.ts",
  "src/app/api/booking/[subdomain]/create-payment-intent/route.ts",
  "src/app/api/mobile/schedule/book/route.ts",
]) {
  assert.match(read(route), /await newCustomersOnlyRuleError\(/, `${route} checks new customers only`)
}
for (const neverRefuses of [
  "src/lib/booking-payment-settlement.ts",
  "src/lib/credit-purchase-settlement.ts",
  "src/lib/payments/provider-credit-purchase.ts",
  "src/lib/staff-class-booking.ts",
  "src/app/api/booking/[subdomain]/confirm-payment/route.ts",
  "src/app/api/mobile/schedule/confirm-payment/route.ts",
]) {
  assert.doesNotMatch(read(neverRefuses), /newCustomersOnlyRuleError|class-access-check/, `${neverRefuses} never applies it`)
}
// The card checkout checks it before it creates or reserves anything.
const cardCheckout = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
assert.ok(cardCheckout.indexOf("await newCustomersOnlyRuleError(") < cardCheckout.indexOf("const validWaitlistClaimId = await db.$transaction"))
// A class with its own switches never decides what plain credits cost or include.
assert.match(read("src/lib/standard-credit-price.ts"), /!hasClassAccessRules\(classAccessRulesFromConfig\(classType\.bookingFlowConfig\)\)/)
// The booking page says so before the customer gets to pay.
for (const page of ["src/app/(booking)/[subdomain]/book/page.tsx", "src/app/(booking)/[subdomain]/embed/page.tsx"]) {
  assert.match(read(page), /classAccessRulesFromConfig\(selectedSlot\?\.classType\.bookingFlowConfig\)\.newCustomersOnly/)
}

// --- What the class form saves ------------------------------------------------------------------
const off = { noIntroOffer: false, newCustomersOnly: false }
const event = { isEvent: true, showOnBookingPage: true, creditsCanPay: false }
// Exactly what the form sent before the panel existed, when no switch is on:
assert.equal(panel.buildClassBookingFlowConfigForSave({ override: null, event: null, access: off }), null)
assert.deepEqual(panel.buildClassBookingFlowConfigForSave({ override: null, event, access: off }), { event })
assert.deepEqual(panel.buildClassBookingFlowConfigForSave({ override: { enabledModes: ["single"] }, event: null, access: off }), { enabledModes: ["single"], event: null })
assert.deepEqual(panel.buildClassBookingFlowConfigForSave({ override: { enabledModes: ["single"], event: { isEvent: true } }, event, access: off }), { enabledModes: ["single"], event })
// With a switch on:
assert.deepEqual(panel.buildClassBookingFlowConfigForSave({ override: null, event: null, access: { ...off, noIntroOffer: true } }), { access: { noIntroOffer: true } })
assert.deepEqual(
  panel.buildClassBookingFlowConfigForSave({ override: { packSizes: [5], access: { newCustomersOnly: true } }, event, access: { noIntroOffer: true, newCustomersOnly: false } }),
  { packSizes: [5], event, access: { noIntroOffer: true } },
  "the form's switches win over whatever was loaded"
)
// Switching both off again takes the block away completely.
assert.deepEqual(panel.buildClassBookingFlowConfigForSave({ override: { packSizes: [5], access: { newCustomersOnly: true } }, event: null, access: off }), { packSizes: [5], event: null })
// And what is saved comes back as it was set.
const roundTrip = flowConfig.sanitizeClassBookingFlowOverrideInput(panel.buildClassBookingFlowConfigForSave({ override: null, event, access: { noIntroOffer: true, newCustomersOnly: true } }))
assert.deepEqual(rules.classAccessRulesFromConfig(roundTrip), { noIntroOffer: true, newCustomersOnly: true })
assert.equal(roundTrip?.event?.isEvent, true)

// --- The panel's summary line and offer list -------------------------------------------------------
const notEvent = { isEvent: false, showOnBookingPage: false, creditsCanPay: false }
assert.equal(
  panel.describeWhoCanBook({ event: notEvent, access: off, welcomeOfferOn: true }),
  "Anyone can book it, paying your usual prices or using class credits from a pack, membership or gift. New people can start with your welcome offer here."
)
assert.equal(
  panel.describeWhoCanBook({ event: notEvent, access: { noIntroOffer: true, newCustomersOnly: true }, welcomeOfferOn: true }),
  "Only people who have never booked with you can book it, paying your usual prices or using class credits from a pack, membership or gift. The welcome offer can't be bought with it."
)
assert.equal(
  panel.describeWhoCanBook({ event: notEvent, access: { noIntroOffer: true, newCustomersOnly: false }, welcomeOfferOn: false }),
  "Anyone can book it, paying your usual prices or using class credits from a pack, membership or gift."
)
assert.equal(
  panel.describeWhoCanBook({ event, access: off, welcomeOfferOn: true }),
  "Anyone can book it, at its own price. Memberships, packs and other class credits can't be used: everyone pays separately. The welcome offer, packs and memberships aren't sold with it."
)
assert.match(panel.describeWhoCanBook({ event: { ...event, creditsCanPay: true }, access: off, welcomeOfferOn: true }), /A class credit can pay for a place too\./)

const covering = panel.offersCoveringClass({
  classTypeId: "ct-1",
  isEvent: false,
  specialOffers: [
    { id: "a", name: "Come back: 4 classes", state: "LIVE", classTypeIds: [] },
    { id: "b", name: "Mat only", state: "LIVE", classTypeIds: ["ct-2"] },
    { id: "c", name: "Reformer starter", state: "LIVE", classTypeIds: ["ct-1", "ct-3"] },
    { id: "d", name: "Old one", state: "ENDED", classTypeIds: [] },
    { id: "e", name: "Pay now, book later", state: "LIVE", creditsOnly: true, classTypeIds: ["ct-2"] },
  ],
  codes: [
    { id: "p1", name: "Summer", code: "SUMMER20", active: true, classTypeIds: [] },
    { id: "p2", name: "Paused", code: "OLD", active: false, classTypeIds: [] },
    { id: "p3", name: "Mat", code: "MAT5", active: true, classTypeIds: ["ct-2"] },
    { id: "p4", name: "This class", code: "REF10", active: true, classTypeIds: ["ct-1"] },
  ],
})
assert.deepEqual(covering.specialOffers, [
  { id: "a", name: "Come back: 4 classes", onlySomeClasses: false },
  { id: "c", name: "Reformer starter", onlySomeClasses: true },
  { id: "e", name: "Pay now, book later", onlySomeClasses: false },
])
assert.deepEqual(covering.codes.map((code) => code.name), ["SUMMER20 (Summer)", "REF10 (This class)"])
// Special offers never include an event; codes can still be used on one.
const eventCovering = panel.offersCoveringClass({ classTypeId: "ct-1", isEvent: true, specialOffers: [{ id: "a", name: "x", state: "LIVE", classTypeIds: [] }], codes: [{ id: "p1", name: "Summer", code: "SUMMER20", active: true, classTypeIds: [] }] })
assert.deepEqual(eventCovering.specialOffers, [])
assert.equal(eventCovering.codes.length, 1)

// The class pages render the panel in the slot the classes session marked, and save through the helper.
for (const page of ["src/app/(dashboard)/studio/classes/new/page.tsx", "src/app/(dashboard)/studio/classes/[classTypeId]/page.tsx"]) {
  const source = read(page)
  // In the combined form the panel sits inside the class form's card, in the marked slot.
  assert.match(source, /<section data-slot="who-can-book"[^>]*>\s*<Card[^>]*>\s*<CardContent[^>]*>\s*<ClassWhoCanBookPanel/)
  assert.match(source, /bookingFlowConfig: buildClassBookingFlowConfigForSave\(/)
}

newCustomerChecks().then(
  () => console.log("class who-can-book logic passed"),
  (error) => {
    console.error(error)
    process.exit(1)
  }
)

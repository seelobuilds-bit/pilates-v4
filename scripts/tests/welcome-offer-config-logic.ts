import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Marketing > Offers (review round, 26 Sep 2026): one place for the welcome offer, special offer
// links, discount codes and gift vouchers. The welcome offer is the studio's intro offer, edited with
// the same rules as the Booking flow page, and old addresses still land in the right place.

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
const welcome = require("../../src/lib/welcome-offer-config") as typeof import("../../src/lib/welcome-offer-config")
const flowConfig = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
const version = require("../../src/lib/booking-flow-config-version") as typeof import("../../src/lib/booking-flow-config-version")
/* eslint-enable @typescript-eslint/no-require-imports */

// Money and day boxes behave like the Booking flow editor's.
assert.equal(welcome.parseMoneyInput(""), null)
assert.equal(welcome.parseMoneyInput("60"), 60)
assert.equal(welcome.parseMoneyInput("59.999"), 60)
assert.equal(welcome.parseMoneyInput("-1"), undefined)
assert.equal(welcome.parseMoneyInput("abc"), undefined)
assert.equal(welcome.moneyInputValue(null), "")
assert.equal(welcome.moneyInputValue(65), "65")
assert.equal(welcome.parseOptionalDaysInput(""), null)
assert.equal(welcome.parseOptionalDaysInput("30"), 30)
assert.equal(welcome.parseOptionalDaysInput("0"), undefined)

const intro = { id: "intro-1", label: "Intro Offer", description: "3 classes to start", packSize: 3, discountPercent: 0, fixedPrice: null, expiresAfterDays: 30 }

// Riverflow's shape: one studio-wide price.
const riverflow = flowConfig.parseStudioBookingFlowConfig({ normal: { enabledModes: ["intro", "single"], introOffers: [{ ...intro, fixedPrice: 65 }] } })
const riverflowLocations = [{ id: "rf-1", name: "Riverflow", currency: "eur" }]
const [riverflowSummary] = welcome.summarizeWelcomeOffers(riverflow, riverflowLocations)
assert.equal(riverflowSummary.onSale, true)
assert.deepEqual(riverflowSummary.offers.map((offer) => [offer.packSize, offer.fixedPrice, offer.locationFixedPrice, offer.expiresAfterDays]), [[3, 65, null, 30]])

// Reformed's shape: a price per location, one override matched by name only.
const reformed = flowConfig.parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["intro", "single", "pack"],
    introOffers: [intro],
    locationOverrides: [
      { locationId: "donegal", introOffers: [{ ...intro, fixedPrice: 60 }] },
      { locationName: "Enniskillen", introOffers: [{ ...intro, fixedPrice: 50 }] },
    ],
  },
})
const reformedLocations = [
  { id: "donegal", name: "Donegal Town", currency: "eur" },
  { id: "enniskillen", name: "Enniskillen", currency: "gbp" },
  { id: "sligo", name: "Sligo", currency: "eur" },
]
const reformedSummary = welcome.summarizeWelcomeOffers(reformed, reformedLocations)
assert.deepEqual(reformedSummary.map((entry) => [entry.location.name, entry.onSale, entry.offers[0]?.fixedPrice, entry.offers[0]?.locationFixedPrice]), [
  ["Donegal Town", true, 60, 60],
  ["Enniskillen", true, 50, 50],
  ["Sligo", true, null, null],
])

// A location that switched intro off shows as not on sale.
const introOffAtSligo = flowConfig.parseStudioBookingFlowConfig({
  normal: { ...reformed.normal, locationOverrides: [...(reformed.normal.locationOverrides || []), { locationId: "sligo", enabledModes: ["single"] }] },
})
assert.equal(welcome.summarizeWelcomeOffers(introOffAtSligo, reformedLocations)[2].onSale, false)

// Editing the offer changes the studio's intro offer and nothing else.
const renamed = welcome.applyWelcomeOfferEdit(reformed, { kind: "offer", offerId: "intro-1", patch: { label: "Welcome offer", packSize: 4, expiresAfterDays: 45 } })
assert.equal(renamed.normal.introOffers[0].label, "Welcome offer")
assert.equal(renamed.normal.introOffers[0].packSize, 4)
assert.equal(renamed.normal.introOffers[0].expiresAfterDays, 45)
// Everything else is exactly what the settings parser gives back for the saved settings.
const reparsed = flowConfig.parseStudioBookingFlowConfig(reformed)
assert.deepEqual(
  { ...renamed.normal, introOffers: [], locationOverrides: [] },
  { ...reparsed.normal, introOffers: [], locationOverrides: [] },
  "only the intro offer changes"
)
// Reformed's locations each keep their own copy of the offer (Donegal Town by id, Enniskillen by
// name). A change "everywhere" reaches those copies too, and each keeps its own price.
for (const [locationId, locationName, price] of [["donegal", "Donegal Town", 60], ["enniskillen", "Enniskillen", 50]] as const) {
  const flow = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: renamed, locationId, locationName })
  const offer = flow.introOffers.find((entry) => entry.id === "intro-1")
  assert.deepEqual(
    [offer?.label, offer?.packSize, offer?.expiresAfterDays, offer?.fixedPrice],
    ["Welcome offer", 4, 45, price],
    `${locationName} sells the renamed offer at its own price`
  )
}
// The Booking flow editor's intro offer fields do the same, through the same helper.
const editorRenamed = welcome.applyIntroOfferChangeEverywhere(reparsed.normal, "intro-1", { label: "From the editor", discountPercent: 20 })
assert.ok(editorRenamed.locationOverrides?.every((override) => override.introOffers?.[0]?.label === "From the editor"))
assert.ok(editorRenamed.locationOverrides?.every((override) => override.introOffers?.[0]?.discountPercent === 0), "pricing stays per location")
assert.equal(editorRenamed.introOffers[0].discountPercent, 20)
assert.equal(welcome.applyIntroOfferChangeEverywhere(reparsed.normal, "intro-1", { fixedPrice: 99 }).locationOverrides, reparsed.normal.locationOverrides, "a price change leaves location copies alone")
assert.match(read("src/components/studio/studio-booking-flow-editor.tsx"), /setNormal\(\(normal\) => applyIntroOfferChangeEverywhere\(normal, offerId, patch\)\)/)
const describedEverywhere = welcome.applyWelcomeOfferEdit(reformed, { kind: "offer", offerId: "intro-1", patch: { description: "New here? Start with 3 classes." } })
assert.ok(describedEverywhere.normal.locationOverrides?.every((override) => override.introOffers?.[0]?.description === "New here? Start with 3 classes."))
// The studio-wide price only changes locations without their own price.
const studioPrice = welcome.applyWelcomeOfferEdit(reformed, { kind: "offer", offerId: "intro-1", patch: { fixedPrice: 70 } })
assert.deepEqual(
  welcome.summarizeWelcomeOffers(studioPrice, reformedLocations).map((entry) => entry.offers[0]?.fixedPrice),
  [60, 50, 70]
)
assert.deepEqual(welcome.applyWelcomeOfferEdit(reformed, { kind: "offer", offerId: "missing", patch: { label: "x" } }), reparsed)
// A half-typed name stays as typed until it's saved.
assert.equal(welcome.applyWelcomeOfferEdit(reformed, { kind: "offer", offerId: "intro-1", patch: { label: "" } }).normal.introOffers[0].label, "")

// A location price: an existing override keeps its other options; the booking page sees the price.
const cheaperDonegal = welcome.applyWelcomeOfferEdit(reformed, { kind: "locationPrice", location: { id: "donegal", name: "Donegal Town" }, offerId: "intro-1", fixedPrice: 55 })
const donegalFlow = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: cheaperDonegal, locationId: "donegal", locationName: "Donegal Town" })
assert.equal(flowConfig.calculateBookingFlowPrice({ basePrice: 20, bookingType: "intro", flow: donegalFlow, offerId: "intro-1" }), 55)
const enniskillenFlow = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: cheaperDonegal, locationId: "enniskillen", locationName: "Enniskillen" })
assert.equal(flowConfig.calculateBookingFlowPrice({ basePrice: 20, bookingType: "intro", flow: enniskillenFlow, offerId: "intro-1" }), 50, "matched by name")
assert.equal(cheaperDonegal.normal.locationOverrides?.length, 2)

// The first price for a location copies the studio's options into a new override, as the Booking
// flow editor does, so nothing else about that location changes.
const sligoPrice = welcome.applyWelcomeOfferEdit(reformed, { kind: "locationPrice", location: { id: "sligo", name: "Sligo" }, offerId: "intro-1", fixedPrice: 58 })
const sligoOverride = welcome.findLocationOverride(sligoPrice.normal, { id: "sligo", name: "Sligo" })
assert.ok(sligoOverride)
assert.equal(sligoOverride.locationId, "sligo")
// Only the welcome offer is added for that location: copying every plan would stop later
// studio-wide pack or membership changes from reaching it.
assert.deepEqual(Object.keys(sligoOverride).sort(), ["introOffers", "locationId", "locationName"])
const packPriceChanged = flowConfig.parseStudioBookingFlowConfig({
  ...sligoPrice,
  normal: { ...sligoPrice.normal, packOffers: sligoPrice.normal.packOffers.map((offer) => ({ ...offer, fixedPrice: 99 })) },
})
const sligoPacks = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: packPriceChanged, locationId: "sligo", locationName: "Sligo" })
assert.ok(sligoPacks.packOffers.length > 0 && sligoPacks.packOffers.every((offer) => offer.fixedPrice === 99), "studio-wide pack prices still reach Sligo")
assert.deepEqual(sligoPacks.enabledModes, reparsed.normal.enabledModes, "Sligo sells what the studio sells")
const sligoFlow = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: sligoPrice, locationId: "sligo", locationName: "Sligo" })
assert.equal(flowConfig.calculateBookingFlowPrice({ basePrice: 20, bookingType: "intro", flow: sligoFlow, offerId: "intro-1" }), 58)
// Clearing it goes back to the studio price.
const sligoCleared = welcome.applyWelcomeOfferEdit(sligoPrice, { kind: "locationPrice", location: { id: "sligo", name: "Sligo" }, offerId: "intro-1", fixedPrice: null })
assert.equal(welcome.summarizeWelcomeOffers(sligoCleared, reformedLocations)[2].offers[0].locationFixedPrice, null)

// Changes to an offer removed on the Booking flow page meanwhile are reported, not dropped quietly.
assert.deepEqual(
  welcome.welcomeOfferEditsForMissingOffers(reformed, [
    { kind: "offer", offerId: "intro-1", patch: { label: "x" } },
    { kind: "offer", offerId: "removed", patch: { label: "y" } },
  ]).map((edit) => edit.offerId),
  ["removed"]
)
assert.match(read("src/components/studio/offers/welcome-offer-section.tsx"), /That welcome offer was removed on the Booking flow page, so your changes to it weren't saved\./)
// The settings always hold an intro offer, so the real empty state is "switched off".
assert.equal(welcome.welcomeOfferOnSaleAnywhere(reformed, reformedLocations), true)
const introOff = flowConfig.parseStudioBookingFlowConfig({ normal: { enabledModes: ["single", "pack"], introOffers: [intro] } })
assert.equal(welcome.welcomeOfferOnSaleAnywhere(introOff, reformedLocations), false)
assert.match(read("src/components/studio/offers/welcome-offer-section.tsx"), /The welcome offer is switched off, so first-timers don&apos;t see it at checkout\./)

// Saving replays the page's changes onto the latest saved settings: a change made on the Booking
// flow page in the meantime survives.
const edits = [
  { kind: "offer" as const, offerId: "intro-1", patch: { label: "Welcome offer" } },
  { kind: "locationPrice" as const, location: { id: "donegal", name: "Donegal Town" }, offerId: "intro-1", fixedPrice: 55 },
]
const savedMeanwhile = flowConfig.parseStudioBookingFlowConfig({ normal: { ...reformed.normal, maxAdvanceBookingDays: 60 } })
const replayed = welcome.applyWelcomeOfferEdits(savedMeanwhile, edits)
assert.equal(replayed.normal.maxAdvanceBookingDays, 60)
assert.equal(replayed.normal.introOffers[0].label, "Welcome offer")
assert.equal(welcome.summarizeWelcomeOffers(replayed, reformedLocations)[0].offers[0].fixedPrice, 55)
assert.deepEqual(welcome.applyWelcomeOfferEdits(reformed, []), reparsed)

// Marketing: one Offers tab; old tabs and pages land on the matching section.
const marketing = read("src/app/(dashboard)/studio/marketing/page.tsx")
assert.match(marketing, /const MARKETING_TABS = \["automations", "campaigns", "segments", "templates", "social", "offers", "app-notifications"\]/)
assert.doesNotMatch(marketing, /TabsTrigger value="promotions"/)
assert.match(marketing, /if \(requestedTab === "promotions"\) \{\s*setActiveTab\("offers"\)\s*setOfferSection\("codes"\)/)
assert.match(marketing, /<OffersHub key=\{offerSection \|\| "welcome"\} initialSection=\{offerSection\} \/>/)
assert.match(read("src/app/(dashboard)/studio/marketing/offers/page.tsx"), /redirect\("\/studio\/marketing\?tab=offers&section=links"\)/)
assert.match(read("src/app/(dashboard)/studio/marketing/promotions/page.tsx"), /redirect\("\/studio\/marketing\?tab=offers&section=codes"\)/)
const hub = read("src/components/studio/offers/offers-hub.tsx")
for (const label of ["Welcome offer", "Special offer links", "Discount codes", "Gift vouchers"]) {
  assert.match(hub, new RegExp(`label: "${label}"`))
}
assert.match(hub, /href="\/studio\/gifts"/)
// The Booking flow page points to the new place, and the welcome offer saves the same setting.
assert.match(read("src/app/(dashboard)/studio/booking-flow/page.tsx"), /href="\/studio\/marketing\?tab=offers&section=welcome"/)
const section = read("src/components/studio/offers/welcome-offer-section.tsx")
assert.match(section, /body: JSON\.stringify\(\{ appConfig: \{ bookingFlowConfig: next, bookingFlowConfigVersion:/)
assert.match(section, /next = applyWelcomeOfferEdits\(latest\.appConfig\?\.bookingFlowConfig, edits\)/)

// Saving from one page never overwrites a change saved from the other one since it was opened.
const stored = { normal: { introOffers: [{ id: "intro-1", fixedPrice: 60 }], maxAdvanceBookingDays: 14 }, vault: { enabled: false } }
const sameReordered = { vault: { enabled: false }, normal: { maxAdvanceBookingDays: 14, introOffers: [{ fixedPrice: 60, id: "intro-1" }] } }
assert.equal(version.bookingFlowConfigVersion(stored), version.bookingFlowConfigVersion(sameReordered), "key order doesn't matter")
assert.equal(version.bookingFlowConfigVersion({ a: 1, b: undefined }), version.bookingFlowConfigVersion({ a: 1 }), "as stored in JSON")
assert.equal(version.bookingFlowConfigVersion(null), version.bookingFlowConfigVersion(undefined))
assert.notEqual(
  version.bookingFlowConfigVersion(stored),
  version.bookingFlowConfigVersion({ ...stored, normal: { ...stored.normal, maxAdvanceBookingDays: 21 } })
)
const loaded = version.bookingFlowConfigVersion(stored)
assert.equal(version.bookingFlowConfigChangedSince(loaded, sameReordered), false)
assert.equal(version.bookingFlowConfigChangedSince(loaded, { ...stored, normal: { ...stored.normal, maxAdvanceBookingDays: 21 } }), true)
assert.equal(version.bookingFlowConfigChangedSince(undefined, { anything: true }), false, "callers that send no version are unchanged")
const settingsRoute = read("src/app/api/studio/settings/route.ts")
assert.match(settingsRoute, /bookingFlowConfigVersion: bookingFlowConfigVersion\(studio\.appConfig\?\.bookingFlowConfig\)/, "GET tells the page what it loaded")
assert.match(
  settingsRoute,
  /bookingFlowConfigChangedSince\(appConfig\?\.bookingFlowConfigVersion, currentStudio\.appConfig\?\.bookingFlowConfig\)[\s\S]{0,200}code: "BOOKING_FLOW_CHANGED" \},\s*\{ status: 409 \}/
)
assert.ok(
  settingsRoute.indexOf('code: "BOOKING_FLOW_CHANGED"') < settingsRoute.indexOf("const studio = await db.studio.update("),
  "the check runs before anything is written"
)
assert.match(version.BOOKING_FLOW_CHANGED_MESSAGE, /changed somewhere else\. Reload to see the latest\./)
// The Settings page never edits the booking flow, so it no longer sends its (possibly old) copy back,
// and the API leaves the saved settings alone when a save doesn't include them.
const settingsPage = read("src/app/(dashboard)/studio/settings/page.tsx")
assert.doesNotMatch(settingsPage, /bookingFlowConfig: targetStudio\.bookingFlow/)
assert.match(settingsRoute, /appConfig\?\.bookingFlowConfig === undefined\s*\? undefined/)
assert.match(settingsRoute, /\.\.\.\(nextBookingFlowConfig !== undefined && \{ bookingFlowConfig: nextBookingFlowConfig \}\)/)
const bookingFlowPage = read("src/app/(dashboard)/studio/booking-flow/page.tsx")
assert.match(bookingFlowPage, /bookingFlowConfigVersion: studio\.bookingFlowVersion,/)
assert.match(section, /bookingFlowConfigVersion: latest\.bookingFlowConfigVersion/)
assert.match(section, /if \(response\.status !== 409 \|\| data\?\.code !== "BOOKING_FLOW_CHANGED"\) break/)

console.log("Welcome offer and Offers page logic passed")

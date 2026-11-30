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
const overview = require("../../src/lib/offers-overview") as typeof import("../../src/lib/offers-overview")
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
// One shared rule (src/lib/booking-flow-editing.ts) for every screen that changes an intro offer.
assert.match(read("src/lib/booking-flow-editing.ts"), /export function updateIntroOffer[\s\S]{0,260}return applyIntroOfferChangeEverywhere\(normal, offerId, patch\)/)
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
assert.match(read("src/components/studio/offers/welcome-offer-section.tsx"), /That welcome offer was removed in another window, so your changes to it weren't saved\./)
// The settings always hold an intro offer, so the real empty state is "switched off".
assert.equal(welcome.welcomeOfferOnSaleAnywhere(reformed, reformedLocations), true)
const introOff = flowConfig.parseStudioBookingFlowConfig({ normal: { enabledModes: ["single", "pack"], introOffers: [intro] } })
assert.equal(welcome.welcomeOfferOnSaleAnywhere(introOff, reformedLocations), false)
assert.match(read("src/components/studio/offers/welcome-offer-section.tsx"), /The welcome offer is switched off, so first-timers don\\u2019t see it at checkout\./)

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

// Offers & codes has its own page (/studio/offers, 29 Nov 2026). Marketing keeps an Offers tab that
// shows the summary cards and opens that page; every old address is sent on to the matching section.
const marketing = read("src/app/(dashboard)/studio/marketing/page.tsx")
assert.match(marketing, /const MARKETING_TABS = \["automations", "campaigns", "segments", "templates", "social", "offers", "app-notifications"\]/)
assert.doesNotMatch(marketing, /TabsTrigger value="promotions"/)
assert.match(marketing, /const offersAddress = offersPathForOldMarketingLink\(window\.location\.search\)\s*if \(offersAddress\) \{\s*router\.replace\(offersAddress\)/)
assert.match(marketing, /<TabsContent value="offers">\s*<OffersInMarketing onOpen=\{\(href\) => router\.push\(href\)\} \/>/)
assert.doesNotMatch(marketing, /<OffersHub/, "offers are set up in one place only: the Offers page")
assert.equal(overview.OFFERS_PATH, "/studio/offers")
assert.equal(overview.offersPath(), "/studio/offers")
assert.equal(overview.offersPath("codes"), "/studio/offers?section=codes")
assert.equal(overview.offersPath("nonsense"), "/studio/offers")
for (const key of overview.OFFER_SECTION_KEYS) {
  assert.equal(overview.offersPathForOldMarketingLink(`?tab=offers&section=${key}`), `/studio/offers?section=${key}`)
}
assert.equal(overview.offersPathForOldMarketingLink("?tab=offers"), "/studio/offers")
assert.equal(overview.offersPathForOldMarketingLink("tab=offers&section=nonsense"), "/studio/offers")
assert.equal(overview.offersPathForOldMarketingLink("?tab=promotions"), "/studio/offers?section=codes")
for (const other of ["", "?tab=automations", "?tab=campaigns&section=codes", "?section=codes"]) {
  assert.equal(overview.offersPathForOldMarketingLink(other), null, `Marketing keeps ${other || "its own address"}`)
}
assert.match(read("src/app/(dashboard)/studio/marketing/offers/page.tsx"), /redirect\("\/studio\/offers\?section=links"\)/)
assert.match(read("src/app/(dashboard)/studio/marketing/promotions/page.tsx"), /redirect\("\/studio\/offers\?section=codes"\)/)
const offersRoute = read("src/app/(dashboard)/studio/offers/page.tsx")
assert.match(offersRoute, /<OffersPage initialSection=\{typeof section === "string" \? section : null\} \/>/)
const offersPage = read("src/components/studio/offers/offers-page.tsx")
assert.match(offersPage, /<OffersHub key=\{initialSection \|\| "overview"\} initialSection=\{initialSection\} \/>/)
// balance push (29 Nov 2026): Offers is grouped by what the studio is trying to do and opens on an
// overview. The section keys in old links are unchanged; gift vouchers are edited here now.
const hub = read("src/components/studio/offers/offers-hub.tsx")
assert.deepEqual(overview.OFFER_SECTION_INFO.map((entry) => [entry.key, entry.label, entry.goal]), [
  ["welcome", "Welcome offer", "Welcome new people"],
  ["links", "Special offers", "Win people back"],
  ["referrals", "Refer a friend", "Get members to bring a friend"],
  ["gifts", "Gift vouchers", "Sell classes as a gift"],
  ["codes", "Discount codes", "Give money off with a code"],
  ["qr", "QR codes", "Bring people in from print"],
])
for (const key of ["welcome", "links", "codes", "gifts", "qr", "referrals"]) assert.equal(overview.resolveOfferView(key), key)
assert.equal(overview.resolveOfferView(null), "overview")
assert.equal(overview.resolveOfferView("nonsense"), "overview")
assert.match(hub, /<GiftCreditSettings \/>/)
assert.match(read("src/app/(dashboard)/studio/gifts/page.tsx"), /redirect\("\/studio\/offers\?section=gifts"\)/)
assert.match(read("src/app/(dashboard)/studio/settings/page.tsx"), /id="gift-credits"[\s\S]{0,700}href="\/studio\/offers\?section=gifts"/)
// The address keeps only the section (no leftover ?tab= from the Marketing days).
assert.doesNotMatch(hub, /searchParams\.set\("tab"/)
assert.match(hub, /url\.searchParams\.set\("section", next\)/)
// The status line on each overview card.
assert.deepEqual(overview.welcomeStatus({ onSale: true, offers: [{ label: "Intro", packSize: 3, priceLabel: "€45.00" }] }), { text: "On · 3 classes for €45.00", on: true })
assert.deepEqual(overview.welcomeStatus({ onSale: true, offers: [{ label: "Intro", packSize: 1, priceLabel: null }, { label: "Two", packSize: 2, priceLabel: null }] }), { text: "On · 1 class · +1 more", on: true })
assert.deepEqual(overview.welcomeStatus({ onSale: false, offers: [{ label: "Intro", packSize: 3, priceLabel: "€45.00" }] }), { text: "Switched off · 3 classes for €45.00", on: false })
assert.deepEqual(overview.welcomeStatus({ onSale: true, offers: [] }), { text: "Not set up yet", on: false })
assert.deepEqual(overview.specialOffersStatus([]), { text: "No offers yet", on: false })
assert.deepEqual(overview.specialOffersStatus([{ state: "LIVE", stats: { used: 2 } }, { state: "ENDED", stats: { used: 5 } }]), { text: "1 live · 7 uses so far", on: true })
assert.deepEqual(overview.specialOffersStatus([{ state: "ENDED", stats: { used: 1 } }]), { text: "None live · 1 use so far", on: false })
assert.deepEqual(overview.giftStatus({ enabled: true, giftsSold: 3 }), { text: "On · 3 gifts sold", on: true })
assert.deepEqual(overview.giftStatus({ enabled: false, giftsSold: 0 }), { text: "Off", on: false })
assert.deepEqual(overview.discountCodesStatus([{ active: true }, { active: false }]), { text: "1 active · 1 paused", on: true })
assert.deepEqual(overview.discountCodesStatus([]), { text: "No codes yet", on: false })
assert.deepEqual(overview.qrCodesStatus([{ paused: false }, { paused: true }]), { text: "1 working · 1 paused", on: true })
assert.deepEqual(overview.referralStatus({ live: false }), { text: "Not switched on for members", on: false })

// The welcome offer's whole set-up is in Offers now: on/off, add, remove, picked first, % off.
// Each change is the Booking flow editor's own rule, replayed onto the latest saved settings.
const twoLocations = flowConfig.parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["intro", "single", "pack"],
    defaultSelection: { mode: "intro", offerId: "intro-1" },
    introOffers: [intro],
    locationOverrides: [
      { locationId: "donegal", enabledModes: ["intro", "single", "pack"], introOffers: [{ ...intro, fixedPrice: 60 }] },
      { locationName: "Enniskillen", introOffers: [{ ...intro, fixedPrice: 50 }] },
    ],
  },
})
const switchedOff = welcome.applyWelcomeOfferEdit(twoLocations, { kind: "onSale", value: false })
assert.equal(welcome.welcomeOfferOnSaleAnywhere(switchedOff, reformedLocations), false)
assert.deepEqual(switchedOff.normal.enabledModes, ["single", "pack"])
assert.deepEqual(switchedOff.normal.defaultSelection.mode, "single", "the preselected option moves off a switched-off offer")
assert.deepEqual(switchedOff.normal.introOffers, twoLocations.normal.introOffers, "the offer and its prices are kept while it's off")
assert.equal(switchedOff.normal.locationOverrides?.find((entry) => entry.locationId === "donegal")?.introOffers?.[0].fixedPrice, 60)
const switchedBackOn = welcome.applyWelcomeOfferEdit(switchedOff, { kind: "onSale", value: true })
assert.ok(welcome.summarizeWelcomeOffers(switchedBackOn, reformedLocations).every((summary) => summary.onSale), "on means on at every location")
// Saving parses the settings; what's on sale survives that.
assert.equal(welcome.welcomeOfferOnSaleAnywhere(flowConfig.parseStudioBookingFlowConfig(switchedOff), reformedLocations), false)
assert.ok(welcome.summarizeWelcomeOffers(flowConfig.parseStudioBookingFlowConfig(switchedBackOn), reformedLocations).every((summary) => summary.onSale))

const added = welcome.applyWelcomeOfferEdit(twoLocations, { kind: "add", offerId: "intro-second" })
assert.deepEqual(added.normal.introOffers.map((offer) => offer.id), ["intro-1", "intro-second"])
assert.equal(welcome.applyWelcomeOfferEdit(added, { kind: "add", offerId: "intro-second" }).normal.introOffers.length, 2, "adding the same offer twice does nothing")
// Adding one while the welcome offer is off leaves it off: only the switch turns it on.
assert.equal(welcome.welcomeOfferOnSaleAnywhere(welcome.applyWelcomeOfferEdit(switchedOff, { kind: "add", offerId: "intro-second" }), reformedLocations), false)
// A new offer can be edited and priced in the same save, and isn't reported as "removed elsewhere".
const addedAndNamed = welcome.applyWelcomeOfferEdits(twoLocations, [
  { kind: "add", offerId: "intro-second" },
  { kind: "offer", offerId: "intro-second", patch: { label: "Two for one", packSize: 2, fixedPrice: 20 } },
  { kind: "pickedFirst", offerId: "intro-second" },
])
assert.deepEqual(addedAndNamed.normal.introOffers.find((offer) => offer.id === "intro-second"), { id: "intro-second", label: "Two for one", description: "First-time client starter credits.", packSize: 2, discountPercent: 0, fixedPrice: 20, expiresAfterDays: null })
assert.deepEqual(addedAndNamed.normal.defaultSelection, { mode: "intro", offerId: "intro-second" })
assert.ok(addedAndNamed.normal.locationOverrides?.every((entry) => entry.defaultSelection?.offerId === "intro-second"))
assert.deepEqual(
  welcome.welcomeOfferEditsForMissingOffers(twoLocations, [
    { kind: "add", offerId: "intro-second" },
    { kind: "offer", offerId: "intro-second", patch: { label: "x" } },
    { kind: "remove", offerId: "gone" },
    { kind: "pickedFirst", offerId: "gone-too" },
    { kind: "onSale", value: false },
  ]).map((edit) => edit.kind),
  ["remove", "pickedFirst"]
)
// The new offer is sold at every location, at its own price.
const savedTwo = flowConfig.parseStudioBookingFlowConfig(addedAndNamed)
for (const summary of welcome.summarizeWelcomeOffers(savedTwo, reformedLocations)) {
  assert.deepEqual(summary.offers.map((offer) => offer.id).sort(), ["intro-1", "intro-second"])
}

// Removing: the last welcome offer stays (switch it off instead); otherwise it goes everywhere,
// including each location's saved copy, so it can't linger on sale at one location.
assert.deepEqual(welcome.applyWelcomeOfferEdit(twoLocations, { kind: "remove", offerId: "intro-1" }).normal.introOffers.map((offer) => offer.id), ["intro-1"])
const withCopies = welcome.applyWelcomeOfferEdit(addedAndNamed, { kind: "locationPrice", location: { id: "donegal", name: "Donegal Town" }, offerId: "intro-second", fixedPrice: 25 })
assert.ok(withCopies.normal.locationOverrides?.find((entry) => entry.locationId === "donegal")?.introOffers?.some((offer) => offer.id === "intro-second"))
const removedSecond = welcome.applyWelcomeOfferEdit(withCopies, { kind: "remove", offerId: "intro-second" })
assert.deepEqual(removedSecond.normal.introOffers.map((offer) => offer.id), ["intro-1"])
assert.ok(removedSecond.normal.locationOverrides?.every((entry) => !entry.introOffers?.some((offer) => offer.id === "intro-second")))
assert.deepEqual(removedSecond.normal.defaultSelection, { mode: "intro", offerId: "intro-1" }, "the pick moves to the offer that's left")
for (const summary of welcome.summarizeWelcomeOffers(flowConfig.parseStudioBookingFlowConfig(removedSecond), reformedLocations)) {
  assert.deepEqual(summary.offers.map((offer) => offer.id), ["intro-1"])
}
// A % off is only a price: it changes the studio's offer and no location's copy.
const percentOff = welcome.applyWelcomeOfferEdit(twoLocations, { kind: "offer", offerId: "intro-1", patch: { discountPercent: 25 } })
assert.equal(percentOff.normal.introOffers[0].discountPercent, 25)
assert.deepEqual(percentOff.normal.locationOverrides, twoLocations.normal.locationOverrides)
// Nothing above touches packs, memberships or single classes.
const asSaved = (config: unknown) => flowConfig.parseStudioBookingFlowConfig(flowConfig.parseStudioBookingFlowConfig(config)).normal
for (const next of [switchedOff, switchedBackOn, added, addedAndNamed, removedSecond, percentOff]) {
  assert.deepEqual(asSaved(next).packOffers, asSaved(twoLocations).packOffers)
  assert.deepEqual(asSaved(next).subscriptionOffers, asSaved(twoLocations).subscriptionOffers)
  assert.deepEqual(asSaved(next).singleOffers, asSaved(twoLocations).singleOffers)
}
const welcomeScreen = read("src/components/studio/offers/welcome-offer-section.tsx")
for (const piece of ['kind: "onSale"', 'kind: "add"', 'kind: "remove"', 'kind: "pickedFirst"', "discountPercent"]) {
  assert.ok(welcomeScreen.includes(piece), `welcome offer screen: ${piece}`)
}
assert.doesNotMatch(welcomeScreen, /href="\/studio\/booking-flow"/, "nothing about the welcome offer needs the Booking flow page any more")
// The Booking flow page points to the new place, and the welcome offer saves the same setting.
assert.match(read("src/app/(dashboard)/studio/booking-flow/page.tsx"), /href="\/studio\/offers\?section=welcome"/)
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

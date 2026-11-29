import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// balance push (29 Nov 2026): the Booking flow page's changes to "what you sell" now live in
// src/lib/booking-flow-editing.ts so Products, Offers > Welcome offer and Booking page settings
// all change the saved settings in exactly the same way. These checks pin that behaviour.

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
const editing = require("../../src/lib/booking-flow-editing") as typeof import("../../src/lib/booking-flow-editing")
const flowConfig = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
/* eslint-enable @typescript-eslint/no-require-imports */

const intro = { id: "intro-1", label: "Intro Offer", description: "3 classes", packSize: 3, discountPercent: 0, fixedPrice: 45, expiresAfterDays: 30 }
const single = { id: "single-drop-in", label: "Single Session", description: "One class", pricingMode: "classPrice" as const, fixedPrice: null, discountPercent: null }
const pack5 = { id: "pack-5", label: "5 Class Pack", description: "", packSize: 5, discountPercent: 0, autoRenewEnabled: false, fixedPrice: 80, expiresAfterDays: 60 }
const pack10 = { id: "pack-10", label: "10 Class Pack", description: "", packSize: 10, discountPercent: 0, autoRenewEnabled: true, fixedPrice: 150, expiresAfterDays: 90 }
const member = { id: "sub-8", label: "8 a month", description: "", billingInterval: "month" as const, intervalCount: 1, creditsPerInterval: 8, discountPercent: 0, fixedPrice: 110 }

// A two-location studio shaped like Reformed: a full saved copy per location with its own prices.
const studio = flowConfig.parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["intro", "single", "recurring", "pack"],
    defaultSelection: { mode: "intro", offerId: "intro-1" },
    introOffers: [intro],
    singleOffers: [single],
    subscriptionOffers: [member],
    packOffers: [pack5, pack10],
    locationOverrides: [
      {
        locationId: "donegal",
        locationName: "Donegal Town",
        enabledModes: ["intro", "single", "recurring", "pack"],
        defaultSelection: { mode: "intro", offerId: "intro-1" },
        introOffers: [{ ...intro, fixedPrice: 60 }],
        singleOffers: [{ ...single, pricingMode: "fixedPrice", fixedPrice: 21 }],
        subscriptionOffers: [member],
        packOffers: [{ ...pack5, fixedPrice: 100 }, pack10],
      },
    ],
  },
}).normal
const donegal = { id: "donegal", name: "Donegal Town" }
const enniskillen = { id: "enniskillen", name: "Enniskillen" }

// Nothing here ever changes the settings it was given.
const before = JSON.stringify(studio)

// --- Switching a kind of product off and on ---------------------------------------------------
const noIntro = editing.toggleMode(studio, "intro", false)
assert.deepEqual(noIntro.enabledModes, ["single", "recurring", "pack"])
// The preselected option was the intro offer, so it moves to the first kind still on sale.
assert.deepEqual(noIntro.defaultSelection, { mode: "single", offerId: "single-drop-in" })
assert.equal(noIntro.defaultMode, "single")
// The offer itself is kept, so switching back on brings back the same offer and prices.
assert.deepEqual(noIntro.introOffers, studio.introOffers)
// Each location's saved copy follows.
assert.deepEqual(noIntro.locationOverrides?.[0].enabledModes, ["single", "recurring", "pack"])
assert.deepEqual(noIntro.locationOverrides?.[0].defaultSelection, { mode: "single", offerId: "single-drop-in" })
assert.equal(noIntro.locationOverrides?.[0].introOffers?.[0].fixedPrice, 60)

const introBack = editing.toggleMode(noIntro, "intro", true)
assert.deepEqual([...introBack.enabledModes].sort(), ["intro", "pack", "recurring", "single"])
assert.deepEqual([...(introBack.locationOverrides?.[0].enabledModes || [])].sort(), ["intro", "pack", "recurring", "single"])
// Switching back on never moves the preselected option by itself.
assert.deepEqual(introBack.defaultSelection, { mode: "single", offerId: "single-drop-in" })

// Switching off a kind that isn't preselected leaves the preselected option alone.
const noPacks = editing.toggleMode(studio, "pack", false)
assert.deepEqual(noPacks.defaultSelection, { mode: "intro", offerId: "intro-1" })
assert.deepEqual(noPacks.locationOverrides?.[0].defaultSelection, { mode: "intro", offerId: "intro-1" })

// The last kind on sale can't be switched off: something must always be bookable.
const onlySingle = flowConfig.parseStudioBookingFlowConfig({ normal: { enabledModes: ["single"], singleOffers: [single] } }).normal
assert.deepEqual(editing.toggleMode(onlySingle, "single", false).enabledModes, ["single"])

// A location with no saved list of kinds follows the studio's.
const looseLocation = { ...studio, locationOverrides: [{ locationId: "donegal", locationName: "Donegal Town", introOffers: [intro] }] }
assert.deepEqual(editing.toggleMode(looseLocation, "pack", false).locationOverrides?.[0].enabledModes, ["intro", "single", "recurring"])

// --- The preselected option -------------------------------------------------------------------
const packDefault = editing.setDefaultSelection(studio, "pack", "pack-10")
assert.deepEqual(packDefault.defaultSelection, { mode: "pack", offerId: "pack-10" })
assert.equal(packDefault.defaultMode, "pack")
assert.deepEqual(packDefault.locationOverrides?.[0].defaultSelection, { mode: "pack", offerId: "pack-10" })
assert.equal(packDefault.locationOverrides?.[0].defaultMode, "pack")

// --- Changing a product -----------------------------------------------------------------------
assert.equal(editing.updatePackOffer(studio, "pack-5", { fixedPrice: 85 }).packOffers[0].fixedPrice, 85)
assert.equal(editing.updatePackOffer(studio, "pack-5", { fixedPrice: 85 }).packOffers[1].fixedPrice, 150)
// A studio-wide pack change doesn't touch a location's own saved price.
assert.equal(editing.updatePackOffer(studio, "pack-5", { fixedPrice: 85 }).locationOverrides?.[0].packOffers?.[0].fixedPrice, 100)
assert.equal(editing.updateSubscriptionOffer(studio, "sub-8", { creditsPerInterval: 12 }).subscriptionOffers[0].creditsPerInterval, 12)
assert.equal(editing.updateSingleOffer(studio, "single-drop-in", { label: "Drop-in" }).singleOffers[0].label, "Drop-in")
// The intro offer's name and classes reach each location's copy; its price there stays.
const renamedIntro = editing.updateIntroOffer(studio, "intro-1", { label: "Welcome: 3 classes", packSize: 4, fixedPrice: 50 })
assert.equal(renamedIntro.introOffers[0].label, "Welcome: 3 classes")
assert.equal(renamedIntro.introOffers[0].fixedPrice, 50)
assert.equal(renamedIntro.locationOverrides?.[0].introOffers?.[0].label, "Welcome: 3 classes")
assert.equal(renamedIntro.locationOverrides?.[0].introOffers?.[0].packSize, 4)
assert.equal(renamedIntro.locationOverrides?.[0].introOffers?.[0].fixedPrice, 60)

// --- A price at one location ------------------------------------------------------------------
const donegalPack = editing.setLocationPackPrice(studio, donegal, "pack-10", 180)
assert.equal(donegalPack.locationOverrides?.length, 1)
assert.deepEqual(donegalPack.locationOverrides?.[0].packOffers?.map((offer) => offer.fixedPrice), [100, 180])
assert.equal(donegalPack.packOffers[1].fixedPrice, 150)
// Blank puts the location back on the normal price.
assert.equal(editing.setLocationPackPrice(donegalPack, donegal, "pack-10", null).locationOverrides?.[0].packOffers?.[1].fixedPrice, null)

// A location's first price makes a full copy of the studio's products for it (as it always has).
const enniskillenFirst = editing.setLocationSubscriptionPrice(studio, enniskillen, "sub-8", 95)
assert.equal(enniskillenFirst.locationOverrides?.length, 2)
const enniskillenCopy = editing.getLocationOverride(enniskillenFirst, enniskillen)
assert.equal(enniskillenCopy?.subscriptionOffers?.[0].fixedPrice, 95)
assert.deepEqual(enniskillenCopy?.enabledModes, studio.enabledModes)
assert.deepEqual(enniskillenCopy?.packOffers, studio.packOffers)
assert.deepEqual(enniskillenCopy?.introOffers, studio.introOffers)
assert.deepEqual(enniskillenCopy?.defaultSelection, studio.defaultSelection)
// Donegal's own copy is untouched.
assert.deepEqual(editing.getLocationOverride(enniskillenFirst, donegal), studio.locationOverrides?.[0])

// A single class with a location price is charged that price; blank goes back to the class price.
const donegalSingle = editing.setLocationSinglePrice(studio, donegal, "single-drop-in", 23)
assert.deepEqual(
  [donegalSingle.locationOverrides?.[0].singleOffers?.[0].pricingMode, donegalSingle.locationOverrides?.[0].singleOffers?.[0].fixedPrice],
  ["fixedPrice", 23]
)
const donegalSingleBlank = editing.setLocationSinglePrice(studio, donegal, "single-drop-in", null)
assert.deepEqual(
  [donegalSingleBlank.locationOverrides?.[0].singleOffers?.[0].pricingMode, donegalSingleBlank.locationOverrides?.[0].singleOffers?.[0].fixedPrice],
  ["classPrice", null]
)
assert.equal(editing.setLocationIntroPrice(studio, donegal, "intro-1", 55).locationOverrides?.[0].introOffers?.[0].fixedPrice, 55)

// What the checkout charges follows the edit: the same resolver the booking page and apps use.
const charged = (normal: typeof studio, location: { id: string; name: string }, bookingType: "pack" | "recurring" | "intro", offerId: string) =>
  flowConfig.calculateBookingFlowPrice({
    basePrice: 20,
    bookingType,
    flow: flowConfig.resolveClassBookingFlowForLocation({ studioConfig: { normal }, locationId: location.id, locationName: location.name }),
    offerId,
  })
assert.equal(charged(studio, donegal, "pack", "pack-10"), charged(studio, enniskillen, "pack", "pack-10"))
assert.notEqual(charged(donegalPack, donegal, "pack", "pack-10"), charged(studio, donegal, "pack", "pack-10"))
assert.equal(charged(donegalPack, enniskillen, "pack", "pack-10"), charged(studio, enniskillen, "pack", "pack-10"))

// --- Removing a product -----------------------------------------------------------------------
const packRemoved = editing.removeOffer(studio, "pack", "pack-5")
assert.deepEqual(packRemoved.packOffers.map((offer) => offer.id), ["pack-10"])
assert.deepEqual(packRemoved.enabledModes, studio.enabledModes)
assert.deepEqual(packRemoved.defaultSelection, studio.defaultSelection)
// Removing the preselected product moves the preselection to the next of its kind...
const twoPacksDefault = editing.setDefaultSelection(studio, "pack", "pack-5")
assert.deepEqual(editing.removeOffer(twoPacksDefault, "pack", "pack-5").defaultSelection, { mode: "pack", offerId: "pack-10" })
// ...or, with none left of its kind, to the first kind that still has something; the empty kind goes off sale.
const introRemoved = editing.removeOffer(studio, "intro", "intro-1")
assert.deepEqual(introRemoved.introOffers, [])
assert.deepEqual(introRemoved.enabledModes, ["single", "recurring", "pack"])
assert.deepEqual(introRemoved.defaultSelection, { mode: "single", offerId: "single-drop-in" })

// --- Adding a product -------------------------------------------------------------------------
const packAdded = editing.addPackOffer(noPacks, "pack-new")
assert.ok(packAdded.enabledModes.includes("pack"))
assert.deepEqual(packAdded.packOffers[2], {
  id: "pack-new",
  label: "Class Pack 3",
  description: "Credit bundle for future bookings.",
  packSize: 8,
  discountPercent: 15,
  autoRenewEnabled: true,
  expiresAfterDays: null,
})
assert.deepEqual(editing.addIntroOffer(studio, "intro-new").introOffers[1], {
  id: "intro-new",
  label: "Intro Offer 2",
  description: "First-time client starter credits.",
  packSize: 4,
  discountPercent: 0,
  fixedPrice: null,
  expiresAfterDays: null,
})
assert.deepEqual(editing.addSubscriptionOffer(studio, "sub-new").subscriptionOffers[1], {
  id: "sub-new",
  label: "Membership 2",
  description: "Recurring access to this class.",
  billingInterval: "week",
  intervalCount: 1,
  creditsPerInterval: 1,
  discountPercent: 10,
})
assert.deepEqual(editing.addSingleOffer(studio, "single-new").singleOffers[1], {
  id: "single-new",
  label: "Single Session 2",
  description: "A one-off class booking option.",
  pricingMode: "classPrice",
  fixedPrice: null,
  discountPercent: null,
})
assert.match(editing.createOfferId("pack"), /^pack-[a-z0-9]{8}$/)

// --- Hiding a class or a teacher from customers -----------------------------------------------
const hidden = editing.setClassTypeHidden(studio, "ct-1", true)
assert.deepEqual(hidden.hiddenClassTypeIds, ["ct-1"])
assert.deepEqual(editing.setClassTypeHidden(hidden, "ct-1", true).hiddenClassTypeIds, ["ct-1"])
assert.deepEqual(editing.setClassTypeHidden(hidden, "ct-1", false).hiddenClassTypeIds, [])
assert.deepEqual(editing.setTeacherHidden(studio, "t-1", true).hiddenTeacherIds, ["t-1"])
assert.deepEqual(editing.setTeacherHidden(editing.setTeacherHidden(studio, "t-1", true), "t-1", false).hiddenTeacherIds, [])

// Every result survives the server's own clean-up on save unchanged in what it sells.
for (const next of [noIntro, introBack, packDefault, donegalPack, enniskillenFirst, packRemoved, introRemoved, packAdded]) {
  const saved = flowConfig.parseStudioBookingFlowConfig({ normal: next }).normal
  assert.deepEqual(saved.enabledModes, next.enabledModes)
  assert.deepEqual(saved.defaultSelection, next.defaultSelection)
  // (The server lists packs smallest first, so compare them in a fixed order.)
  const packPrices = (offers: typeof next.packOffers) => offers.map((offer) => `${offer.id}:${offer.fixedPrice ?? "-"}`).sort()
  assert.deepEqual(packPrices(saved.packOffers), packPrices(next.packOffers))
  assert.equal(saved.locationOverrides?.length, next.locationOverrides?.length)
}

assert.equal(JSON.stringify(studio), before, "editing helpers must never change the settings they were given")

// The Booking flow editor uses these helpers instead of its own copies.
const editorSource = read("src/components/studio/studio-booking-flow-editor.tsx")
assert.match(editorSource, /from "@\/lib\/booking-flow-editing"/)

console.log("booking flow editing logic passed")

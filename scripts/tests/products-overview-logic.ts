import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// balance push (29 Nov 2026): the Products page (every membership, pack, single class and video plan
// with its price, status and a "buy this" link), and the slimmer Booking page. These checks pin that
// the page shows the price the checkout charges, lists everything that is really on sale, and that
// a product link can only ever open the checkout a customer could already reach by hand.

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
const products = require("../../src/lib/products-overview") as typeof import("../../src/lib/products-overview")
const links = require("../../src/lib/product-links") as typeof import("../../src/lib/product-links")
const editing = require("../../src/lib/booking-flow-editing") as typeof import("../../src/lib/booking-flow-editing")
const flowConfig = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
/* eslint-enable @typescript-eslint/no-require-imports */

const format = (amount: number, currency: string) => `${currency === "gbp" ? "£" : "€"}${amount.toFixed(2)}`

const intro = { id: "intro-1", label: "Intro Offer", description: "", packSize: 3, discountPercent: 0, fixedPrice: 45, expiresAfterDays: 30 }
const single = { id: "single-drop-in", label: "Drop-in", description: "", pricingMode: "classPrice" as const, fixedPrice: null, discountPercent: null }
const pack5 = { id: "pack-5", label: "5 Class Pack", description: "", packSize: 5, discountPercent: 10, autoRenewEnabled: false, fixedPrice: null, expiresAfterDays: 60 }
const pack10 = { id: "pack-10", label: "10 Class Pack", description: "", packSize: 10, discountPercent: 0, autoRenewEnabled: true, fixedPrice: 150, expiresAfterDays: null }
const member = { id: "sub-8", label: "8 a month", description: "", billingInterval: "month" as const, intervalCount: 1, creditsPerInterval: 8, discountPercent: 0, fixedPrice: 110 }
const oldPack = { id: "pack-old", label: "Old 20 Pack", description: "", packSize: 20, discountPercent: 0, autoRenewEnabled: false, fixedPrice: 300, expiresAfterDays: null }

// Two locations in two currencies; Donegal has its own full copy (its own prices, and a pack the
// studio no longer lists), Enniskillen follows the studio.
const config = {
  normal: {
    enabledModes: ["intro", "single", "recurring", "pack"],
    defaultSelection: { mode: "pack", offerId: "pack-10" },
    introOffers: [intro],
    singleOffers: [single],
    subscriptionOffers: [member],
    packOffers: [pack5, pack10],
    locationOverrides: [
      {
        locationId: "donegal",
        locationName: "Donegal Town",
        enabledModes: ["intro", "single", "pack"],
        introOffers: [{ ...intro, fixedPrice: 60 }],
        singleOffers: [{ ...single, pricingMode: "fixedPrice", fixedPrice: 21 }],
        subscriptionOffers: [member],
        packOffers: [pack5, { ...pack10, fixedPrice: 180 }, oldPack],
      },
    ],
  },
}
const locations = [
  { id: "donegal", name: "Donegal Town", currency: "eur" },
  { id: "enniskillen", name: "Enniskillen", currency: "gbp" },
]
const classPrices = [17, 20]
const rows = products.buildProductRows({ config, locations, classPrices, studioCurrency: "eur", format })
const row = (key: string) => {
  const found = [...rows.recurring, ...rows.pack, ...rows.single, ...rows.intro].find((entry) => entry.key === key)
  assert.ok(found, `row ${key}`)
  return found
}

// Every product is listed once, under its kind, in the order the page shows them.
assert.deepEqual(products.PRODUCT_KINDS.map((kind) => [kind.mode, kind.title]), [["recurring", "Memberships"], ["pack", "Class packs"], ["single", "Single classes"], ["intro", "Welcome offer"]])
assert.deepEqual(rows.recurring.map((entry) => entry.key), ["recurring:sub-8"])
assert.deepEqual(rows.pack.map((entry) => entry.key), ["pack:pack-5", "pack:pack-10", "pack:pack-old"])
assert.deepEqual(rows.single.map((entry) => entry.key), ["single:single-drop-in"])
assert.deepEqual(rows.intro.map((entry) => entry.key), ["intro:intro-1"])

// What's in each one, in plain words.
assert.equal(row("recurring:sub-8").detail, "8 classes every month")
assert.equal(row("pack:pack-5").detail, "5 classes · use within 60 days")
assert.equal(row("pack:pack-10").detail, "10 classes · can refill by itself")
assert.equal(row("single:single-drop-in").detail, "One class")
assert.equal(row("intro:intro-1").detail, "3 classes · use within 30 days")
assert.equal(products.describeProduct("recurring", { ...member, billingInterval: "week", intervalCount: 2, creditsPerInterval: 1 }), "1 class every 2 weeks")
assert.equal(products.describeProduct("pack", { ...pack5, expiresAfterDays: null, daysFromFirstClass: 14 }), "Unlimited classes for 14 days from the first class")

// The price on the page is the price the checkout charges: worked out with the same resolver and
// the same price rule, per location.
for (const location of locations) {
  const flow = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: config, locationId: location.id, locationName: location.name })
  for (const entry of [...rows.recurring, ...rows.pack, ...rows.single, ...rows.intro]) {
    const here = entry.prices.find((price) => price.locationId === location.id)
    assert.ok(here)
    const offer = flowConfig.getBookingFlowOffers(flow, entry.mode).find((candidate) => candidate.id === entry.id)
    if (!offer) {
      assert.equal(here.label, null, `${entry.key} isn't sold at ${location.name}`)
      assert.equal(here.onSale, false)
      continue
    }
    const charged = classPrices.map((basePrice) => flowConfig.calculateBookingFlowPrice({ basePrice, bookingType: entry.mode, flow, offerId: entry.id }))
    const low = format(Math.min(...charged), location.currency)
    const high = format(Math.max(...charged), location.currency)
    assert.equal(here.label, low === high ? low : `${low} to ${high}`, `${entry.key} at ${location.name}`)
    assert.equal(here.onSale, flow.enabledModes.includes(entry.mode))
  }
}
// A fixed price that differs by location is shown per location; one that follows the class price as a range.
assert.equal(row("pack:pack-10").priceSummary, "€180.00 Donegal Town · £150.00 Enniskillen")
assert.equal(row("pack:pack-5").priceSummary, "€76.50 to €90.00 Donegal Town · £76.50 to £90.00 Enniskillen")
assert.equal(row("single:single-drop-in").priceSummary, "€21.00 Donegal Town · £17.00 to £20.00 Enniskillen")
assert.equal(row("intro:intro-1").priceSummary, "€60.00 Donegal Town · £45.00 Enniskillen")
// Memberships are switched off at Donegal: the row says where it isn't sold and quotes the price where it is.
assert.equal(row("recurring:sub-8").priceSummary, "£110.00")
assert.deepEqual(row("recurring:sub-8").notSoldAt, ["Donegal Town"])
assert.equal(row("recurring:sub-8").onSale, true)
// A pack left over in one location's own saved prices is still on sale there, so it is listed.
assert.deepEqual(row("pack:pack-old").onlyAtLocations, ["Donegal Town"])
assert.equal(row("pack:pack-old").priceSummary, "€300.00")
assert.equal(row("pack:pack-5").onlyAtLocations, null)
// What's picked first at checkout.
assert.deepEqual([...rows.pack, ...rows.recurring].filter((entry) => entry.pickedFirst).map((entry) => entry.key), ["pack:pack-10"])

// The "On sale" switch on each group: on while that kind is sold anywhere.
assert.equal(products.productKindOnSale(config, locations, "recurring"), true)
assert.equal(products.productKindOnSale(editing.toggleMode(flowConfig.parseStudioBookingFlowConfig(config).normal, "recurring", false) && { normal: editing.toggleMode(flowConfig.parseStudioBookingFlowConfig(config).normal, "recurring", false) }, locations, "recurring"), false)
assert.equal(products.productKindOnSale({ normal: { enabledModes: ["single"] } }, [], "pack"), false)
assert.equal(products.productKindOnSale({ normal: { enabledModes: ["single"] } }, [], "single"), true)

// A studio with one price everywhere, or with no locations yet, gets one plain price.
const simple = products.buildProductRows({ config: { normal: { enabledModes: ["single", "pack"], singleOffers: [single], packOffers: [pack10] } }, locations: [], classPrices: [25], studioCurrency: "eur", format })
assert.equal(simple.pack[0].priceSummary, "€150.00")
assert.equal(simple.single[0].priceSummary, "€25.00")
assert.equal(simple.pack[0].onSale, true)
// With no classes yet, a product that follows the class price says so instead of showing €0.
const noClasses = products.buildProductRows({ config: { normal: { enabledModes: ["single", "pack"], singleOffers: [single], packOffers: [pack5, pack10] } }, locations: [], classPrices: [], studioCurrency: "eur", format })
assert.equal(noClasses.single[0].priceSummary, "Follows the class price")
assert.equal(noClasses.pack.find((entry) => entry.id === "pack-10")?.priceSummary, "€150.00")
// A kind that's switched off keeps its products on the page, marked not on sale.
const packsOff = products.buildProductRows({ config: { normal: { enabledModes: ["single"], singleOffers: [single], packOffers: [pack10] } }, locations: [], classPrices: [25], studioCurrency: "eur", format })
assert.equal(packsOff.pack[0].onSale, false)
assert.equal(packsOff.pack[0].priceSummary, "€150.00")

// Removing a product on the Products page takes it away everywhere, including a location's own copy.
const parsedNormal = flowConfig.parseStudioBookingFlowConfig(config).normal
const afterRemove = { normal: editing.removeOfferEverywhere(parsedNormal, "pack", "pack-10") }
const rowsAfterRemove = products.buildProductRows({ config: afterRemove, locations, classPrices, studioCurrency: "eur", format })
assert.deepEqual(rowsAfterRemove.pack.map((entry) => entry.key), ["pack:pack-5", "pack:pack-old"])
// (The old page's remove left Donegal's copy behind, still on sale there.)
const oldRemove = products.buildProductRows({ config: { normal: editing.removeOffer(parsedNormal, "pack", "pack-10") }, locations, classPrices, studioCurrency: "eur", format })
assert.deepEqual(oldRemove.pack.find((entry) => entry.id === "pack-10")?.onlyAtLocations, ["Donegal Town"])
// It was picked first, so the pick moves to a product that still exists.
assert.deepEqual(afterRemove.normal.defaultSelection, { mode: "pack", offerId: "pack-5" })

// Video subscriptions: customers' plans only, with monthly and yearly prices.
assert.deepEqual(
  products.buildVideoPlanRows({
    fallbackCurrency: "eur",
    format,
    plans: [
      { id: "v1", name: "Studio at home", monthlyPrice: 15, yearlyPrice: 150, currency: "EUR", isActive: true, audience: "CLIENTS", _count: { subscribers: 12 } },
      { id: "v2", name: "Teacher training", monthlyPrice: 30, isActive: true, audience: "TEACHERS" },
      { id: "v3", name: "Everything", monthlyPrice: 20, quarterlyPrice: 50, yearlyPrice: null, isActive: false, audience: "ALL" },
    ],
  }),
  [
    { id: "v1", name: "Studio at home", priceSummary: "€15.00 a month · €150.00 a year", active: true, subscribers: 12 },
    { id: "v3", name: "Everything", priceSummary: "€20.00 a month", active: false, subscribers: 0 },
  ]
)

// --- "Buy this" links ---------------------------------------------------------------------------
assert.equal(links.buildProductBuyPath({ subdomain: "reformed", mode: "pack", offerId: "pack-10" }), "/reformed/book?buy=pack%3Apack-10")
assert.equal(links.buildProductBuyPath({ subdomain: "reformed", mode: "recurring", offerId: "sub-8", locationId: "donegal" }), "/reformed/book?buy=recurring%3Asub-8&location=donegal")
assert.equal(links.buildVideoPlansPath("reformed"), "/reformed/account?tab=subscriptions")
// What the link says is read back exactly, and anything odd is ignored (the normal page opens).
for (const [mode, offerId] of [["pack", "pack-10"], ["recurring", "subscription-1a2b3c4d"], ["single", "single-drop-in"], ["intro", "intro-1"]] as const) {
  const path = links.buildProductBuyPath({ subdomain: "s", mode, offerId })
  assert.deepEqual(links.parseProductBuyParam(new URL(path, "https://x.test").searchParams.get("buy")), { mode, offerId })
}
for (const bad of [null, "", "pack", "pack:", ":pack-10", "gift:pack-10", "membership:sub-8", `pack:${"x".repeat(81)}`]) {
  assert.equal(links.parseProductBuyParam(bad), null, `ignored: ${bad}`)
}
// On the booking page the link only opens the "buy without picking a class" checkout that already
// exists: never with an offer link, a class link or a gift link, only when the studio has that
// checkout switched on, and only for a product that is on sale at that location.
const bookingPage = read("src/app/(booking)/[subdomain]/book/page.tsx")
assert.match(bookingPage, /const buyFromUrl = offerTokenFromUrl \|\| classSessionIdFromUrl \|\| giftFromUrl \? null : parseProductBuyParam\(searchParams\.get\("buy"\)\)/)
assert.match(bookingPage, /if \(parseStudioBookingFlowConfig\(studioData\.bookingFlowConfig\)\.normal\.buyCreditsOnlyEnabled === false\) return\s+if \(studioData\.locations\.length === 0\) return\s+buyCheckoutStartedRef\.current = true\s+startCreditPurchase\(\{ product: buyFromUrl, locationId: locationFromUrl \}\)/)
assert.match(bookingPage, /preferred && flow\.enabledModes\.includes\(preferred\.mode\)\s+\? getBookingFlowOffers\(flow, preferred\.mode\)\.find\(\(offer\) => offer\.id === preferred\.offerId\) \|\| null/)
// The existing "Buy credits" button still starts the same checkout with no product picked.
assert.match(bookingPage, /onClick=\{\(\) => startCreditPurchase\(\)\}/)
assert.doesNotMatch(bookingPage, /onClick=\{startCreditPurchase\}/)
// No payment route knows about the link: the customer pays through the normal credits checkout.
for (const route of ["src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts", "src/app/api/booking/[subdomain]/create-payment-intent/route.ts"]) {
  assert.doesNotMatch(read(route), /product-links|parseProductBuyParam/)
}

// --- The pages ----------------------------------------------------------------------------------
const board = read("src/components/studio/products/products-board.tsx")
// Products saves the same setting, with the same "changed elsewhere" guard, as the page it replaces.
assert.match(board, /body: JSON\.stringify\(\{ appConfig: \{ bookingFlowConfig: config, bookingFlowConfigVersion: version \} \}\)/)
assert.match(board, /data\?\.code === "BOOKING_FLOW_CHANGED"/)
// Every change goes through the shared editing helpers.
for (const helper of ["toggleMode", "addSubscriptionOffer", "addPackOffer", "addSingleOffer", "updateSingleOffer", "updateSubscriptionOffer", "updatePackOffer", "setLocationSinglePrice", "setLocationSubscriptionPrice", "setLocationPackPrice", "setDefaultSelection", "removeOfferEverywhere"]) {
  assert.ok(board.includes(`editing.${helper}(`), `Products uses editing.${helper}`)
}
assert.match(read("src/app/(dashboard)/studio/products/page.tsx"), /<ProductsBoard \/>/)
// The Booking page keeps how booking works, and points to where the rest went.
const bookingSettings = read("src/components/studio/studio-booking-flow-editor.tsx")
for (const group of ["First screen", "How far ahead people can book", "What customers see", "Video library box"]) {
  assert.ok(bookingSettings.includes(`<CardTitle>${group}</CardTitle>`), `Booking page group: ${group}`)
}
for (const setting of ["defaultPublicView", "publicViewToggleEnabled", "buyCreditsOnlyEnabled", "bookingStartDate", "maxAdvanceBookingDays", "memberMaxAdvanceBookingDays", "nextPeriodMembershipCredits", "failedPaymentGraceDays", "publicAvailabilityDisplay", "lowAvailabilityThreshold", "hideClassTypeNames", "hideTeacherNames", "toggleHiddenClassType", "toggleHiddenTeacher", "showSubscriptionPlans", "showBundles", "showCourses", "headline", "subheadline"]) {
  assert.ok(bookingSettings.includes(setting), `Booking page still sets ${setting}`)
}
const bookingPageSettings = read("src/app/(dashboard)/studio/booking-flow/page.tsx")
assert.match(bookingPageSettings, /href="\/studio\/products"/)
assert.match(bookingPageSettings, /href="\/studio\/marketing\?tab=offers&section=welcome"/)

console.log("products overview logic passed")

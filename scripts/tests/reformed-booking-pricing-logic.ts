import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  calculateBookingFlowPrice,
  parseStudioBookingFlowConfig,
  resolveClassBookingFlowForLocation,
} from "../../src/lib/booking-flow-config"
import { buildReformedBookingFlowConfig } from "../../src/lib/reformed-booking-flow-config"

const studioConfig = parseStudioBookingFlowConfig(buildReformedBookingFlowConfig())
assert.equal(studioConfig.normal.bookingStartDate, null, "Reformed should not have a booking start-date restriction")

function flowFor(locationName: string) {
  return resolveClassBookingFlowForLocation({
    studioConfig,
    locationName,
  })
}

function priceFor(locationName: string, bookingType: "single" | "recurring" | "pack", offerId: string) {
  const flow = flowFor(locationName)

  return calculateBookingFlowPrice({
    basePrice: 999,
    bookingType,
    flow,
    offerId,
  })
}

function multiSeatCheckoutTotal(input: {
  locationName: string
  bookingType: "recurring" | "pack"
  offerId: string
  selectedSpots: number
  existingCredits?: number
}) {
  const flow = flowFor(input.locationName)
  const singlePrice = calculateBookingFlowPrice({
    basePrice: 999,
    bookingType: "single",
    flow,
    offerId: "single-drop-in",
  })
  const offer = resolveClassBookingFlowForLocation({
    studioConfig,
    locationName: input.locationName,
  }).subscriptionOffers.find((entry) => entry.id === input.offerId) ||
    flow.packOffers.find((entry) => entry.id === input.offerId)
  assert.ok(offer, `missing offer ${input.offerId}`)
  const includedCredits = "creditsPerInterval" in offer ? offer.creditsPerInterval : offer.packSize
  const basePrice = calculateBookingFlowPrice({
    basePrice: 999,
    bookingType: input.bookingType,
    flow,
    offerId: input.offerId,
  })
  const existingCreditsApplied = Math.min(input.existingCredits || 0, Math.max(0, input.selectedSpots - includedCredits))
  const extraDropIns = Math.max(0, input.selectedSpots - includedCredits - existingCreditsApplied)
  return basePrice + extraDropIns * singlePrice
}

assert.deepEqual(studioConfig.normal.enabledModes, ["single", "recurring", "pack"])
assert.equal(studioConfig.normal.defaultSelection.mode, "single")
assert.equal(studioConfig.normal.defaultSelection.offerId, "single-drop-in")

assert.equal(priceFor("Donegal Town", "single", "single-drop-in"), 21)
assert.equal(priceFor("Donegal Town", "pack", "pack-5"), 100)
assert.equal(priceFor("Donegal Town", "pack", "pack-10"), 180)
assert.equal(priceFor("Donegal Town", "pack", "pack-20"), 340)
assert.equal(priceFor("Donegal Town", "recurring", "membership-4"), 70)
assert.equal(priceFor("Donegal Town", "recurring", "membership-8"), 140)
assert.equal(priceFor("Donegal Town", "recurring", "membership-12"), 210)

assert.equal(priceFor("Enniskillen", "single", "single-drop-in"), 17)
assert.equal(priceFor("Enniskillen", "pack", "pack-5"), 80)
assert.equal(priceFor("Enniskillen", "pack", "pack-10"), 150)
assert.equal(priceFor("Enniskillen", "pack", "pack-20"), 280)
assert.equal(priceFor("Enniskillen", "recurring", "membership-4"), 55)
assert.equal(priceFor("Enniskillen", "recurring", "membership-8"), 110)
assert.equal(priceFor("Enniskillen", "recurring", "membership-12"), 165)

assert.equal(multiSeatCheckoutTotal({
  locationName: "Donegal Town",
  bookingType: "recurring",
  offerId: "membership-4",
  selectedSpots: 4,
}), 70)
assert.equal(multiSeatCheckoutTotal({
  locationName: "Donegal Town",
  bookingType: "recurring",
  offerId: "membership-4",
  selectedSpots: 5,
}), 91)
assert.equal(multiSeatCheckoutTotal({
  locationName: "Donegal Town",
  bookingType: "recurring",
  offerId: "membership-4",
  selectedSpots: 6,
  existingCredits: 2,
}), 70)
assert.equal(multiSeatCheckoutTotal({
  locationName: "Enniskillen",
  bookingType: "recurring",
  offerId: "membership-4",
  selectedSpots: 5,
}), 72)
assert.equal(multiSeatCheckoutTotal({
  locationName: "Donegal Town",
  bookingType: "pack",
  offerId: "pack-5",
  selectedSpots: 6,
}), 121)
assert.equal(multiSeatCheckoutTotal({
  locationName: "Enniskillen",
  bookingType: "pack",
  offerId: "pack-5",
  selectedSpots: 6,
  existingCredits: 1,
}), 80)

const updateScript = readFileSync(path.join(process.cwd(), "scripts", "update-reformed-booking-pricing.ts"), "utf8")
assert.match(updateScript, /classType\.updateMany/)
assert.match(updateScript, /bookingFlowConfig:\s*Prisma\.JsonNull/)

console.log("Reformed booking pricing logic passed")

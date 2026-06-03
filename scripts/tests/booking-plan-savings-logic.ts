import assert from "node:assert/strict"
import {
  parseStudioBookingFlowConfig,
  resolveClassBookingFlowForLocation,
} from "../../src/lib/booking-flow-config"
import {
  calculatePackSavingPercent,
  calculateSingleBookingPrice,
  calculateSubscriptionSavingPercent,
  formatSavingLabel,
} from "../../src/lib/booking-flow-savings"
import { buildReformedBookingFlowConfig } from "../../src/lib/reformed-booking-flow-config"

const studioConfig = parseStudioBookingFlowConfig(buildReformedBookingFlowConfig())

function flowFor(locationName: string) {
  return resolveClassBookingFlowForLocation({
    studioConfig,
    locationName,
  })
}

function subscriptionSaving(locationName: string, offerId: string) {
  const flow = flowFor(locationName)
  const offer = flow.subscriptionOffers.find((entry) => entry.id === offerId)
  assert.ok(offer, `Missing ${offerId}`)
  return calculateSubscriptionSavingPercent({
    basePrice: 999,
    flow,
    offer,
    singlePrice: calculateSingleBookingPrice({ basePrice: 999, flow }),
  })
}

function packSaving(locationName: string, offerId: string) {
  const flow = flowFor(locationName)
  const offer = flow.packOffers.find((entry) => entry.id === offerId)
  assert.ok(offer, `Missing ${offerId}`)
  return calculatePackSavingPercent({
    basePrice: 999,
    flow,
    offer,
    singlePrice: calculateSingleBookingPrice({ basePrice: 999, flow }),
  })
}

assert.equal(subscriptionSaving("Donegal Town", "membership-4"), 17)
assert.equal(subscriptionSaving("Donegal Town", "membership-8"), 17)
assert.equal(subscriptionSaving("Donegal Town", "membership-12"), 17)
assert.equal(packSaving("Donegal Town", "pack-5"), 5)
assert.equal(packSaving("Donegal Town", "pack-10"), 14)
assert.equal(packSaving("Donegal Town", "pack-20"), 19)

assert.equal(subscriptionSaving("Enniskillen", "membership-4"), 2)
assert.equal(subscriptionSaving("Enniskillen", "membership-8"), 2)
assert.equal(subscriptionSaving("Enniskillen", "membership-12"), 2)
assert.equal(packSaving("Enniskillen", "pack-5"), 0)
assert.equal(packSaving("Enniskillen", "pack-10"), 0)
assert.equal(packSaving("Enniskillen", "pack-20"), 0)

assert.equal(formatSavingLabel(17, "Save up to"), "Save up to 17%")
assert.equal(formatSavingLabel(0, "Save up to"), "Fixed price")

console.log("Booking plan savings logic passed")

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

function priceFor(locationName: string, bookingType: "single" | "recurring" | "pack", offerId: string) {
  const flow = resolveClassBookingFlowForLocation({
    studioConfig,
    locationName,
  })

  return calculateBookingFlowPrice({
    basePrice: 999,
    bookingType,
    flow,
    offerId,
  })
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

assert.equal(priceFor("Enniskillen", "single", "single-drop-in"), 14)
assert.equal(priceFor("Enniskillen", "pack", "pack-5"), 80)
assert.equal(priceFor("Enniskillen", "pack", "pack-10"), 150)
assert.equal(priceFor("Enniskillen", "pack", "pack-20"), 280)
assert.equal(priceFor("Enniskillen", "recurring", "membership-4"), 55)
assert.equal(priceFor("Enniskillen", "recurring", "membership-8"), 110)
assert.equal(priceFor("Enniskillen", "recurring", "membership-12"), 165)

const updateScript = readFileSync(path.join(process.cwd(), "scripts", "update-reformed-booking-pricing.ts"), "utf8")
assert.match(updateScript, /classType\.updateMany/)
assert.match(updateScript, /bookingFlowConfig:\s*Prisma\.JsonNull/)

for (const locationName of ["Donegal Town", "Enniskillen"]) {
  const flow = resolveClassBookingFlowForLocation({ studioConfig, locationName })
  assert.equal(flow.packOffers.find((offer) => offer.id === "pack-5")?.expiresAfterDays, 60)
  assert.equal(flow.packOffers.find((offer) => offer.id === "pack-10")?.expiresAfterDays, 120)
  assert.equal(flow.packOffers.find((offer) => offer.id === "pack-20")?.expiresAfterDays, 180)
}

console.log("Reformed booking pricing logic passed")

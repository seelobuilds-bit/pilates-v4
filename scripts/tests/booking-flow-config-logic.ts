import assert from "node:assert/strict"
import {
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  parseStudioBookingFlowConfig,
  resolveBookingFlowOffer,
  resolveClassBookingFlow,
  sanitizeClassBookingFlowOverrideInput,
} from "../../src/lib/booking-flow-config"

function assertApprox(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 0.000001, `expected ${actual} to be approximately ${expected}`)
}

const studioFlow = parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["single", "recurring", "pack", "single"],
    defaultMode: "recurring",
    defaultSelection: {
      mode: "recurring",
      offerId: "monthly-unlimited",
    },
    singleOffers: [
      {
        id: "drop-in",
        label: "Drop-in",
        description: "One visit",
        pricingMode: "classPrice",
      },
      {
        id: "intro-fixed",
        label: "Intro Class",
        description: "First visit special",
        pricingMode: "fixedPrice",
        fixedPrice: 12.345,
      },
    ],
    subscriptionOffers: [
      {
        id: "weekly-member",
        label: "Weekly Member",
        description: "Every week",
        billingInterval: "week",
        intervalCount: 1,
        discountPercent: 15,
      },
      {
        id: "monthly-unlimited",
        label: "Monthly Unlimited",
        description: "Monthly membership",
        billingInterval: "month",
        intervalCount: 1,
        discountPercent: 30.25,
      },
    ],
    packOffers: [
      {
        id: "pack-3",
        label: "3 Class Pack",
        description: "Sampler pack",
        packSize: 3,
        discountPercent: 5,
        autoRenewEnabled: false,
      },
      {
        id: "pack-8",
        label: "8 Class Pack",
        description: "Regular pack",
        packSize: 8,
        discountPercent: 101,
        autoRenewEnabled: true,
      },
    ],
  },
  vault: {
    enabled: false,
    headline: "  Digital Studio  ",
    subheadline: "  Courses and memberships  ",
    showSubscriptionPlans: false,
    showBundles: true,
    showCourses: false,
  },
})

assert.deepEqual(studioFlow.normal.enabledModes, ["single", "recurring", "pack"])
assert.equal(studioFlow.normal.defaultMode, "recurring")
assert.deepEqual(studioFlow.normal.defaultSelection, {
  mode: "recurring",
  offerId: "monthly-unlimited",
})
assert.equal(studioFlow.normal.singleOffers[1].fixedPrice, 12.35)
assert.equal(studioFlow.normal.subscriptionOffers[1].discountPercent, 30.3)
assert.deepEqual(studioFlow.normal.packSizes, [3, 8])
assert.deepEqual(studioFlow.normal.packDiscountPercentBySize, { "3": 5, "8": 100 })
assert.equal(studioFlow.normal.autoRenewPackEnabled, true)
assert.deepEqual(studioFlow.vault, {
  enabled: false,
  headline: "Digital Studio",
  subheadline: "Courses and memberships",
  showSubscriptionPlans: false,
  showBundles: true,
  showCourses: false,
})

assert.equal(resolveBookingFlowOffer(studioFlow.normal, "single", "intro-fixed")?.id, "intro-fixed")
assert.equal(calculateBookingFlowPrice({
  basePrice: 35,
  bookingType: "single",
  flow: studioFlow.normal,
  offerId: "intro-fixed",
}), 12.35)
assertApprox(calculateBookingFlowPrice({
  basePrice: 35,
  bookingType: "recurring",
  flow: studioFlow.normal,
  offerId: "monthly-unlimited",
}), 24.395)
assert.equal(calculateBookingFlowPrice({
  basePrice: 35,
  bookingType: "pack",
  flow: studioFlow.normal,
  offerId: "pack-3",
}), 99.75)

const classFlow = resolveClassBookingFlow({
  studioConfig: studioFlow,
  classOverride: {
    enabledModes: ["pack"],
    defaultMode: "pack",
    defaultSelection: {
      mode: "pack",
      offerId: "pack-4",
    },
    packOffers: [
      {
        id: "pack-4",
        label: "4 Class Intensive",
        description: "Short series",
        packSize: 4,
        discountPercent: 20,
        autoRenewEnabled: false,
      },
    ],
  },
})

assert.deepEqual(classFlow.enabledModes, ["pack"])
assert.equal(classFlow.defaultMode, "pack")
assert.deepEqual(classFlow.defaultSelection, { mode: "pack", offerId: "pack-4" })
assert.equal(isBookingTypeAllowed(classFlow, "single"), false)
assert.equal(isBookingTypeAllowed(classFlow, "pack"), true)
assert.equal(calculateBookingFlowPrice({
  basePrice: 35,
  bookingType: "pack",
  flow: classFlow,
}), 112)

const emptyOverride = sanitizeClassBookingFlowOverrideInput({})
assert.equal(emptyOverride, null)

const legacyFlow = parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["recurring", "pack"],
    subscriptionLabel: "Legacy Weekly",
    subscriptionDiscountPercent: 17.777,
    packSizes: [10, "5", 5, 0, 101],
    packDiscountPercentBySize: {
      "5": 12,
      "10": 22,
    },
  },
})

assert.deepEqual(legacyFlow.normal.enabledModes, ["recurring", "pack"])
assert.equal(legacyFlow.normal.subscriptionOffers[0].label, "Legacy Weekly")
assert.equal(legacyFlow.normal.subscriptionOffers[0].discountPercent, 17.8)
assert.deepEqual(legacyFlow.normal.packSizes, [5, 10])
assert.deepEqual(legacyFlow.normal.packDiscountPercentBySize, { "5": 12, "10": 22 })

console.log("Booking flow config logic passed")

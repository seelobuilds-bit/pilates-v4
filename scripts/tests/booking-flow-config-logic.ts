import assert from "node:assert/strict"
import {
  applyClientBookingEligibility,
  calculateBookingFlowPrice,
  isBookingTypeAllowed,
  parseStudioBookingFlowConfig,
  resolveBookingFlowOffer,
  resolveClassBookingFlow,
  resolveClassBookingFlowForLocation,
  resolveStandaloneCreditPurchaseFlow,
  sanitizeClassBookingFlowOverrideInput,
  sanitizeStudioBookingFlowConfigInput,
} from "../../src/lib/booking-flow-config"
import {
  presentClassTypeName,
  presentTeacher,
  presentTeacherName,
  resolveBookingFlowPresentationConfig,
} from "../../src/lib/booking-flow-presentation"
import { formatPublicAvailability } from "../../src/lib/public-booking-availability"
import {
  buildAdvanceBookingDateOptions,
  getBookingStartDate,
  getEffectiveMaxAdvanceBookingDays,
  isDateWithinAdvanceBookingWindow,
  resolveAdvanceBookingDateRange,
} from "../../src/lib/booking-window"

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
    bookingStartDate: "2026-07-15",
    maxAdvanceBookingDays: 45,
    memberMaxAdvanceBookingDays: 90,
    publicAvailabilityDisplay: "low_only",
    lowAvailabilityThreshold: 3,
    hideClassTypeNames: true,
    hideTeacherNames: true,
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
    locationOverrides: [
      {
        locationName: "Donegal Town",
        defaultMode: "single",
        defaultSelection: { mode: "single", offerId: "donegal-drop-in" },
        singleOffers: [
          {
            id: "donegal-drop-in",
            label: "Donegal Drop-in",
            description: "One visit in Donegal",
            pricingMode: "fixedPrice",
            fixedPrice: 21,
          },
        ],
        subscriptionOffers: [
          {
            id: "donegal-membership-4",
            label: "Membership · 4",
            description: "Four classes every four weeks",
            billingInterval: "week",
            intervalCount: 4,
            discountPercent: 0,
            fixedPrice: 70,
          },
        ],
        packOffers: [
          {
            id: "donegal-pack-10",
            label: "10 Class Pass",
            description: "Ten Donegal classes",
            packSize: 10,
            discountPercent: 0,
            autoRenewEnabled: true,
            fixedPrice: 180,
          },
        ],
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
assert.equal(isBookingTypeAllowed(studioFlow.normal, "intro"), false)
assert.equal(studioFlow.normal.defaultMode, "recurring")
assert.deepEqual(studioFlow.normal.defaultSelection, {
  mode: "recurring",
  offerId: "monthly-unlimited",
})
assert.equal(studioFlow.normal.maxAdvanceBookingDays, 45)
assert.equal(studioFlow.normal.memberMaxAdvanceBookingDays, 90)
assert.equal(studioFlow.normal.bookingStartDate, "2026-07-15")
assert.equal(studioFlow.normal.publicAvailabilityDisplay, "low_only")
assert.equal(studioFlow.normal.lowAvailabilityThreshold, 3)
assert.equal(getBookingStartDate({ normal: studioFlow.normal }), "2026-07-15")
assert.equal(studioFlow.normal.hideClassTypeNames, true)
assert.equal(studioFlow.normal.hideTeacherNames, true)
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

const presentation = resolveBookingFlowPresentationConfig(studioFlow)
assert.deepEqual(presentation, {
  hideClassTypeNames: true,
  hideTeacherNames: true,
  hiddenClassTypeIds: [],
  hiddenTeacherIds: [],
})
assert.deepEqual(
  presentClassTypeName({ id: "ct_1", name: "Reformer" }, presentation),
  { id: "ct_1", name: "Class" }
)
assert.deepEqual(
  presentTeacher({ id: "t_1", user: { firstName: "Ada", lastName: "Lovelace" } }, presentation),
  { id: "t_1", user: { firstName: "Instructor", lastName: "" } }
)
assert.equal(presentTeacherName("Ada", "Lovelace", presentation), "Instructor")

assert.equal(formatPublicAvailability({
  spotsLeft: 6,
  capacity: 10,
  display: "exact",
  lowAvailabilityThreshold: 2,
}), "6/10 spots left")
assert.equal(formatPublicAvailability({
  spotsLeft: 6,
  capacity: 10,
  display: "low_only",
  lowAvailabilityThreshold: 2,
}), "Available")
assert.equal(formatPublicAvailability({
  spotsLeft: 2,
  capacity: 10,
  display: "low_only",
  lowAvailabilityThreshold: 2,
}), "2 spots remaining")
assert.equal(formatPublicAvailability({
  spotsLeft: 1,
  capacity: 10,
  display: "low_only",
  lowAvailabilityThreshold: 2,
}), "1 spot remaining")
assert.equal(formatPublicAvailability({
  spotsLeft: 6,
  capacity: 10,
  display: "hidden",
  lowAvailabilityThreshold: 2,
}), "Available")
assert.equal(formatPublicAvailability({
  isFull: true,
  spotsLeft: 0,
  capacity: 10,
  display: "hidden",
  lowAvailabilityThreshold: 2,
  fullLabel: "Waitlist",
}), "Waitlist")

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

const introFlow = parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["intro", "single"],
    defaultSelection: { mode: "intro", offerId: "intro-4" },
    introOffers: [
      {
        id: "intro-4",
        label: "Intro 4",
        description: "Four starter credits",
        packSize: 4,
        fixedPrice: 49,
        discountPercent: 0,
        expiresAfterDays: 60,
      },
    ],
  },
})
assert.deepEqual(introFlow.normal.enabledModes, ["intro", "single"])
assert.equal(resolveBookingFlowOffer(introFlow.normal, "intro", "intro-4")?.id, "intro-4")
assert.equal(calculateBookingFlowPrice({
  basePrice: 20,
  bookingType: "intro",
  flow: introFlow.normal,
  offerId: "intro-4",
}), 49)
assert.equal(isBookingTypeAllowed(introFlow.normal, "intro"), true)

const returningClientFlow = applyClientBookingEligibility(introFlow.normal, {
  introEligible: false,
})
assert.deepEqual(returningClientFlow.enabledModes, ["single"])
assert.equal(returningClientFlow.introOffers.length, 0)
assert.deepEqual(returningClientFlow.defaultSelection, {
  mode: "single",
  offerId: returningClientFlow.singleOffers[0].id,
})
assert.equal(
  applyClientBookingEligibility(introFlow.normal, { introEligible: true }),
  introFlow.normal,
)

const retreatCreditFlow = parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["intro", "single", "pack"],
    defaultSelection: { mode: "single", offerId: "single-drop-in" },
    singleOffers: [
      {
        id: "single-drop-in",
        label: "Single session",
        description: "Uses the selected class price",
        pricingMode: "classPrice",
      },
    ],
    introOffers: [
      {
        id: "intro-4",
        label: "Intro 4",
        description: "Four starter credits",
        packSize: 4,
        fixedPrice: 65,
        discountPercent: 0,
      },
    ],
    packOffers: [
      {
        id: "pack-5",
        label: "5 Class Pack",
        description: "Five credits",
        packSize: 5,
        fixedPrice: 99,
        discountPercent: 0,
        autoRenewEnabled: false,
      },
    ],
  },
}).normal
const firstTimeStandaloneFlow = resolveStandaloneCreditPurchaseFlow(retreatCreditFlow)
assert.deepEqual(firstTimeStandaloneFlow.enabledModes, ["intro", "pack"])
assert.deepEqual(firstTimeStandaloneFlow.defaultSelection, {
  mode: "intro",
  offerId: "intro-4",
})
const returningStandaloneFlow = resolveStandaloneCreditPurchaseFlow(
  applyClientBookingEligibility(retreatCreditFlow, { introEligible: false })
)
assert.deepEqual(returningStandaloneFlow.enabledModes, ["pack"])
assert.deepEqual(returningStandaloneFlow.defaultSelection, {
  mode: "pack",
  offerId: "pack-5",
})

const fixedSingleStandaloneFlow = resolveStandaloneCreditPurchaseFlow(
  parseStudioBookingFlowConfig({
    normal: {
      enabledModes: ["single"],
      singleOffers: [
        {
          id: "fixed-credit",
          label: "Single credit",
          description: "A fixed-price credit for later",
          pricingMode: "fixedPrice",
          fixedPrice: 25,
        },
      ],
    },
  }).normal
)
assert.deepEqual(fixedSingleStandaloneFlow.enabledModes, ["single"])
assert.deepEqual(fixedSingleStandaloneFlow.defaultSelection, {
  mode: "single",
  offerId: "fixed-credit",
})

const multiCurrencyIntroFlow = parseStudioBookingFlowConfig({
  normal: {
    enabledModes: ["intro", "single"],
    defaultSelection: { mode: "intro", offerId: "intro-4" },
    introOffers: [
      {
        id: "intro-4",
        label: "Intro 4",
        description: "Four starter credits",
        packSize: 4,
        fixedPrice: 45,
        discountPercent: 0,
      },
    ],
    locationOverrides: [
      {
        locationName: "Enniskillen",
        introOffers: [
          {
            id: "intro-4",
            label: "Intro 4",
            description: "Stale blank override should inherit fixed price",
            packSize: 4,
            fixedPrice: null,
            discountPercent: 0,
          },
        ],
      },
      {
        locationName: "Donegal Town",
        introOffers: [
          {
            id: "intro-4",
            label: "Intro 4",
            description: "Location-specific EUR intro price",
            packSize: 4,
            fixedPrice: 50,
            discountPercent: 0,
          },
        ],
      },
    ],
  },
})
const enniskillenIntroFlow = resolveClassBookingFlowForLocation({
  studioConfig: multiCurrencyIntroFlow,
  locationName: "Enniskillen",
})
assert.equal(calculateBookingFlowPrice({
  basePrice: 32,
  bookingType: "intro",
  flow: enniskillenIntroFlow,
  offerId: "intro-4",
}), 45)
const donegalIntroFlow = resolveClassBookingFlowForLocation({
  studioConfig: multiCurrencyIntroFlow,
  locationName: "Donegal Town",
})
assert.equal(calculateBookingFlowPrice({
  basePrice: 21,
  bookingType: "intro",
  flow: donegalIntroFlow,
  offerId: "intro-4",
}), 50)

const donegalFlow = resolveClassBookingFlowForLocation({
  studioConfig: studioFlow,
  locationName: "Donegal Town",
})
assert.equal(donegalFlow.bookingStartDate, "2026-07-15")
assert.equal(resolveBookingFlowOffer(donegalFlow, "single", "donegal-drop-in")?.id, "donegal-drop-in")
assert.equal(calculateBookingFlowPrice({
  basePrice: 17,
  bookingType: "single",
  flow: donegalFlow,
  offerId: "donegal-drop-in",
}), 21)
assert.equal(calculateBookingFlowPrice({
  basePrice: 17,
  bookingType: "pack",
  flow: donegalFlow,
  offerId: "donegal-pack-10",
}), 180)
assert.equal(calculateBookingFlowPrice({
  basePrice: 17,
  bookingType: "recurring",
  flow: donegalFlow,
  offerId: "donegal-membership-4",
}), 70)

const classLocationFlow = resolveClassBookingFlowForLocation({
  studioConfig: studioFlow,
  locationName: "Donegal Town",
  classOverride: {
    enabledModes: ["single", "pack"],
    defaultMode: "single",
    locationOverrides: [
      {
        locationName: "Donegal Town",
        singleOffers: [
          {
            id: "single-drop-in",
            label: "Single Session",
            description: "Class-specific Donegal price",
            pricingMode: "fixedPrice",
            fixedPrice: 23,
          },
        ],
      },
    ],
  },
})
assert.equal(classLocationFlow.bookingStartDate, "2026-07-15")
assert.equal(calculateBookingFlowPrice({
  basePrice: 17,
  bookingType: "single",
  flow: classLocationFlow,
  offerId: "single-drop-in",
}), 23)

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
assert.equal(classFlow.bookingStartDate, "2026-07-15")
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
assert.equal(legacyFlow.normal.maxAdvanceBookingDays, 14)
assert.equal(legacyFlow.normal.memberMaxAdvanceBookingDays, 14)
assert.equal(legacyFlow.normal.bookingStartDate, null)
assert.equal(legacyFlow.normal.publicAvailabilityDisplay, "exact")
assert.equal(legacyFlow.normal.lowAvailabilityThreshold, 2)
assert.deepEqual(legacyFlow.normal.packSizes, [5, 10])
assert.deepEqual(legacyFlow.normal.packDiscountPercentBySize, { "5": 12, "10": 22 })

const clampedBookingWindowFlow = parseStudioBookingFlowConfig({
  normal: {
    maxAdvanceBookingDays: 500,
  },
})
assert.equal(clampedBookingWindowFlow.normal.maxAdvanceBookingDays, 365)
assert.equal(clampedBookingWindowFlow.normal.memberMaxAdvanceBookingDays, 365)

const clampedAvailabilityFlow = parseStudioBookingFlowConfig({
  normal: {
    publicAvailabilityDisplay: "low_only",
    lowAvailabilityThreshold: 500,
  },
})
assert.equal(clampedAvailabilityFlow.normal.publicAvailabilityDisplay, "low_only")
assert.equal(clampedAvailabilityFlow.normal.lowAvailabilityThreshold, 99)

const memberBookingWindowFlow = parseStudioBookingFlowConfig({
  normal: {
    maxAdvanceBookingDays: 14,
    memberMaxAdvanceBookingDays: 45,
  },
})
assert.equal(memberBookingWindowFlow.normal.maxAdvanceBookingDays, 14)
assert.equal(memberBookingWindowFlow.normal.memberMaxAdvanceBookingDays, 45)
assert.equal(getEffectiveMaxAdvanceBookingDays({ normal: memberBookingWindowFlow.normal }), 14)
assert.equal(getEffectiveMaxAdvanceBookingDays({ normal: memberBookingWindowFlow.normal }, { hasActiveMembership: true }), 45)
assert.equal(
  isDateWithinAdvanceBookingWindow({
    date: "2026-07-30",
    timeZone: "Europe/Dublin",
    maxAdvanceBookingDays: getEffectiveMaxAdvanceBookingDays({ normal: memberBookingWindowFlow.normal }),
    now: new Date("2026-07-01T10:00:00.000Z"),
  }),
  false
)
assert.equal(
  isDateWithinAdvanceBookingWindow({
    date: "2026-07-30",
    timeZone: "Europe/Dublin",
    maxAdvanceBookingDays: getEffectiveMaxAdvanceBookingDays(
      { normal: memberBookingWindowFlow.normal },
      { hasActiveMembership: true }
    ),
    now: new Date("2026-07-01T10:00:00.000Z"),
  }),
  true
)

const invalidBookingStartDateFlow = parseStudioBookingFlowConfig({
  normal: {
    bookingStartDate: "2026-02-30",
  },
})
assert.equal(invalidBookingStartDateFlow.normal.bookingStartDate, null)
assert.equal(
  parseStudioBookingFlowConfig({ normal: { bookingStartDate: "2026-07-20T00:00:00.000Z" } }).normal
    .bookingStartDate,
  null
)
assert.equal(
  parseStudioBookingFlowConfig({ normal: { bookingStartDate: " 2026-07-20 " } }).normal.bookingStartDate,
  "2026-07-20"
)
assert.equal(
  sanitizeStudioBookingFlowConfigInput({ normal: { bookingStartDate: " 2026-07-20 " } }).normal
    .bookingStartDate,
  "2026-07-20"
)
assert.equal(
  sanitizeStudioBookingFlowConfigInput(
    { normal: { maxAdvanceBookingDays: 30 } },
    { existingValue: { normal: { bookingStartDate: "2026-08-01" } } }
  ).normal.bookingStartDate,
  "2026-08-01"
)
assert.equal(
  sanitizeStudioBookingFlowConfigInput(
    { normal: { bookingStartDate: "   " } },
    { existingValue: { normal: { bookingStartDate: "2026-08-01" } } }
  ).normal.bookingStartDate,
  null
)
assert.equal(
  sanitizeStudioBookingFlowConfigInput(
    { normal: { bookingStartDate: null } },
    { existingValue: { normal: { bookingStartDate: "2026-08-01" } } }
  ).normal.bookingStartDate,
  null
)
assert.throws(
  () => sanitizeStudioBookingFlowConfigInput({ normal: { bookingStartDate: "2026-02-30" } }),
  /Booking start date must be a valid date in YYYY-MM-DD format/
)
assert.throws(
  () => sanitizeStudioBookingFlowConfigInput({ normal: { bookingStartDate: 20260720 } }),
  /Booking start date must be a valid date in YYYY-MM-DD format/
)

const futureBookingStartFlow = parseStudioBookingFlowConfig({
  normal: {
    bookingStartDate: "2026-07-20",
    maxAdvanceBookingDays: 14,
    memberMaxAdvanceBookingDays: 45,
  },
})
const futureStandardRange = resolveAdvanceBookingDateRange({
  timeZone: "Europe/Dublin",
  bookingStartDate: futureBookingStartFlow.normal.bookingStartDate,
  maxAdvanceBookingDays: getEffectiveMaxAdvanceBookingDays({ normal: futureBookingStartFlow.normal }),
  now: new Date("2026-07-01T10:00:00.000Z"),
})
assert.deepEqual(futureStandardRange, {
  today: "2026-07-01",
  startDate: "2026-07-20",
  endDate: "2026-08-02",
  maxAdvanceBookingDays: 14,
})
assert.equal(
  isDateWithinAdvanceBookingWindow({
    date: "2026-07-19",
    timeZone: "Europe/Dublin",
    bookingStartDate: futureBookingStartFlow.normal.bookingStartDate,
    maxAdvanceBookingDays: futureBookingStartFlow.normal.maxAdvanceBookingDays,
    now: new Date("2026-07-01T10:00:00.000Z"),
  }),
  false
)
for (const date of ["2026-07-20", "2026-08-02"]) {
  assert.equal(
    isDateWithinAdvanceBookingWindow({
      date,
      timeZone: "Europe/Dublin",
      bookingStartDate: futureBookingStartFlow.normal.bookingStartDate,
      maxAdvanceBookingDays: futureBookingStartFlow.normal.maxAdvanceBookingDays,
      now: new Date("2026-07-01T10:00:00.000Z"),
    }),
    true
  )
}
assert.equal(
  isDateWithinAdvanceBookingWindow({
    date: "2026-08-03",
    timeZone: "Europe/Dublin",
    bookingStartDate: futureBookingStartFlow.normal.bookingStartDate,
    maxAdvanceBookingDays: futureBookingStartFlow.normal.maxAdvanceBookingDays,
    now: new Date("2026-07-01T10:00:00.000Z"),
  }),
  false
)

const futureMemberRange = resolveAdvanceBookingDateRange({
  timeZone: "Europe/Dublin",
  bookingStartDate: futureBookingStartFlow.normal.bookingStartDate,
  maxAdvanceBookingDays: getEffectiveMaxAdvanceBookingDays(
    { normal: futureBookingStartFlow.normal },
    { hasActiveMembership: true }
  ),
  now: new Date("2026-07-01T10:00:00.000Z"),
})
assert.equal(futureMemberRange.startDate, "2026-07-20")
assert.equal(futureMemberRange.endDate, "2026-09-02")

const futureDateOptions = buildAdvanceBookingDateOptions({
  timeZone: "Europe/Dublin",
  bookingStartDate: futureBookingStartFlow.normal.bookingStartDate,
  maxAdvanceBookingDays: futureBookingStartFlow.normal.maxAdvanceBookingDays,
  now: new Date("2026-07-01T10:00:00.000Z"),
})
assert.equal(futureDateOptions.length, 14)
assert.deepEqual(futureDateOptions[0], {
  date: "2026-07-20",
  label: "Mon, Jul 20",
  isToday: false,
  isTomorrow: false,
})
assert.equal(futureDateOptions.at(-1)?.date, "2026-08-02")

const elapsedStartRange = resolveAdvanceBookingDateRange({
  timeZone: "Europe/Dublin",
  bookingStartDate: "2026-06-01",
  maxAdvanceBookingDays: 14,
  now: new Date("2026-07-01T10:00:00.000Z"),
})
assert.equal(elapsedStartRange.startDate, "2026-07-01")
assert.equal(elapsedStartRange.endDate, "2026-07-14")

const currentDateOptions = buildAdvanceBookingDateOptions({
  timeZone: "Europe/Dublin",
  maxAdvanceBookingDays: 2,
  now: new Date("2026-07-01T10:00:00.000Z"),
})
assert.equal(currentDateOptions[0]?.label, "Today")
assert.equal(currentDateOptions[1]?.label, "Tomorrow")

const dstDateOptions = buildAdvanceBookingDateOptions({
  timeZone: "Europe/Dublin",
  bookingStartDate: "2026-03-28",
  maxAdvanceBookingDays: 4,
  now: new Date("2026-03-01T12:00:00.000Z"),
})
assert.deepEqual(dstDateOptions.map((option) => option.date), [
  "2026-03-28",
  "2026-03-29",
  "2026-03-30",
  "2026-03-31",
])
assert.equal(
  isDateWithinAdvanceBookingWindow({
    date: "not-a-date",
    timeZone: "Europe/Dublin",
    maxAdvanceBookingDays: 14,
    now: new Date("2026-07-01T10:00:00.000Z"),
  }),
  false
)

const timezoneBoundaryNow = new Date("2026-07-01T23:30:00.000Z")
assert.equal(
  resolveAdvanceBookingDateRange({
    timeZone: "Europe/Dublin",
    maxAdvanceBookingDays: 2,
    now: timezoneBoundaryNow,
  }).startDate,
  "2026-07-02"
)
assert.equal(
  resolveAdvanceBookingDateRange({
    timeZone: "America/Los_Angeles",
    maxAdvanceBookingDays: 2,
    now: timezoneBoundaryNow,
  }).startDate,
  "2026-07-01"
)

const memberBookingWindowFallbackFlow = parseStudioBookingFlowConfig({
  normal: {
    maxAdvanceBookingDays: 21,
  },
})
assert.equal(memberBookingWindowFallbackFlow.normal.maxAdvanceBookingDays, 21)
assert.equal(memberBookingWindowFallbackFlow.normal.memberMaxAdvanceBookingDays, 21)

console.log("Booking flow config logic passed")

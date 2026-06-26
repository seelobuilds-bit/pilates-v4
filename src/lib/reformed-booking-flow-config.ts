import type { StudioBookingFlowConfig } from "./booking-flow-config"

const enabledModes = ["single", "recurring", "pack"] as const

function membershipOffer(id: string, classes: number, fixedPrice: number | null) {
  return {
    id,
    label: `${classes} Class Membership`,
    description: `${classes} classes every four weeks.`,
    billingInterval: "week" as const,
    intervalCount: 4,
    creditsPerInterval: classes,
    discountPercent: 0,
    fixedPrice,
  }
}

function packExpiryDays(classes: number) {
  if (classes === 5) return 60
  if (classes === 10) return 120
  if (classes === 20) return 180
  return null
}

function packOffer(classes: number, fixedPrice: number | null) {
  return {
    id: `pack-${classes}`,
    label: `${classes} Class Pack`,
    description: `${classes} class credits.`,
    packSize: classes,
    discountPercent: 0,
    autoRenewEnabled: true,
    fixedPrice,
    expiresAfterDays: packExpiryDays(classes),
  }
}

function singleOffer(fixedPrice: number | null) {
  return {
    id: "single-drop-in",
    label: "Single Class",
    description: "Book one class.",
    pricingMode: fixedPrice === null ? ("classPrice" as const) : ("fixedPrice" as const),
    fixedPrice,
    discountPercent: null,
  }
}

export function buildReformedBookingFlowConfig(): StudioBookingFlowConfig {
  const subscriptionOffers = [
    membershipOffer("membership-4", 4, null),
    membershipOffer("membership-8", 8, null),
    membershipOffer("membership-12", 12, null),
  ]
  const packOffers = [packOffer(5, null), packOffer(10, null), packOffer(20, null)]

  return {
    normal: {
      enabledModes: [...enabledModes],
      defaultMode: "single",
      defaultSelection: { mode: "single", offerId: "single-drop-in" },
      maxAdvanceBookingDays: 14,
      subscriptionDiscountPercent: 0,
      subscriptionLabel: "Class Membership",
      subscriptionDescription: "Choose a recurring class membership.",
      packSizes: [5, 10, 20],
      packDiscountPercentBySize: { "5": 0, "10": 0, "20": 0 },
      autoRenewPackEnabled: true,
      singleOffers: [singleOffer(null)],
      subscriptionOffers,
      packOffers,
      locationOverrides: [
        {
          locationName: "Donegal Town",
          enabledModes: [...enabledModes],
          defaultMode: "single",
          defaultSelection: { mode: "single", offerId: "single-drop-in" },
          singleOffers: [singleOffer(21)],
          subscriptionOffers: [
            membershipOffer("membership-4", 4, 70),
            membershipOffer("membership-8", 8, 140),
            membershipOffer("membership-12", 12, 210),
          ],
          packOffers: [packOffer(5, 100), packOffer(10, 180), packOffer(20, 340)],
        },
        {
          locationName: "Enniskillen",
          enabledModes: [...enabledModes],
          defaultMode: "single",
          defaultSelection: { mode: "single", offerId: "single-drop-in" },
          singleOffers: [singleOffer(14)],
          subscriptionOffers: [
            membershipOffer("membership-4", 4, 55),
            membershipOffer("membership-8", 8, 110),
            membershipOffer("membership-12", 12, 165),
          ],
          packOffers: [packOffer(5, 80), packOffer(10, 150), packOffer(20, 280)],
        },
      ],
    },
    vault: {
      enabled: false,
      headline: "",
      subheadline: "",
      showSubscriptionPlans: false,
      showBundles: false,
      showCourses: false,
    },
  }
}

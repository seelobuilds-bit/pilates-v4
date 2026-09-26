import type { StudioFeatureDefinition } from "../types"

// Free-class voucher codes (RF-CALL-01) have no switch: Charlie decided on 25 September 2026 that
// every studio can make them. The planned "offers.freeWithVoucher" key was never released for saving.

export const offersFeatures = [
  {
    key: "offers.offerLinks",
    area: "offers",
    type: "boolean",
    default: true,
    label: "Special offer links",
    description: "Staff create an offer with its own link. Customers who open it see only that offer, pick a location and class, and pay. Each offer chooses whether only the people it was sent to can use it, or anyone with the link.",
    refs: ["TASK-879CBD2B"],
  },
  {
    key: "offers.introAfterDropIn",
    area: "offers",
    type: "boolean",
    default: false,
    label: "Intro offer after a drop-in",
    description: "Customers who have only bought single classes can still buy the intro offer. Nobody can buy the intro offer twice.",
    refs: ["RRF-029"],
    planned: true,
  },
] as const satisfies readonly StudioFeatureDefinition[]

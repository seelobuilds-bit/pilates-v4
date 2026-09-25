import type { StudioFeatureDefinition } from "../types"

export const offersFeatures = [
  {
    key: "offers.offerLinks",
    area: "offers",
    type: "boolean",
    default: true,
    label: "Special offer links",
    description: "Staff create an offer with its own link. Customers who open it see only that offer, pick a location and class, and pay. Each offer chooses whether only the people it was sent to can use it, or anyone with the link.",
    refs: ["TASK-879CBD2B"],
    planned: true,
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
  {
    key: "offers.freeWithVoucher",
    area: "offers",
    type: "boolean",
    default: false,
    label: "Voucher codes can make a class free",
    description: "A voucher code can bring the price to zero, so the customer books without paying and the use counts towards the code's limit.",
    refs: ["RF-CALL-01"],
    planned: true,
  },
] as const satisfies readonly StudioFeatureDefinition[]

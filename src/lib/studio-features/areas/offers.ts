import type { StudioFeatureDefinition } from "../types"

// Free-class voucher codes (RF-CALL-01) have no switch: Charlie decided on 25 September 2026 that
// every studio can make them. The planned "offers.freeWithVoucher" key was never released for saving.
// "Intro offer after a drop-in" (RRF-029, planned key "offers.introAfterDropIn", never released) became
// the studio's own "Who can buy it" setting in Marketing › Offers › Welcome offer on 29 September 2026:
// anyone who hasn't bought the intro before, on for every studio (src/lib/intro-offer-eligibility.ts).

export const offersFeatures = [
  {
    key: "offers.offerLinks",
    area: "offers",
    type: "boolean",
    default: true,
    label: "Special offer links",
    description: "Staff create an offer with its own link. Customers who open it see only that offer and pick a location, then either book their first class and pay, or just pay (each offer chooses). Each offer chooses whether only the people it was sent to can use it, or anyone with the link.",
    refs: ["TASK-879CBD2B"],
  },
  {
    key: "offers.qrCodes",
    area: "offers",
    type: "boolean",
    default: false,
    label: "QR codes",
    description: "Staff make printable QR codes for leaflets, posters and events in Marketing › Offers › QR codes. Each code opens the booking page, one event, a special offer or the app, can carry a discount code, and shows its own scans, sign-ups, bookings and money.",
    refs: ["Tommy call 15 Oct 2026"],
  },
  {
    key: "offers.referFriend",
    area: "offers",
    type: "boolean",
    default: false,
    label: "Refer a friend",
    description: "The studio runs its own refer-a-friend programme in Marketing › Offers › Refer a friend: each member gets a share link, and when a friend joins and books the member gets the studio's chosen reward (a free class or a % off code) by email. The studio also turns its programme on there.",
    refs: ["Tommy call 15 Oct 2026"],
  },
] as const satisfies readonly StudioFeatureDefinition[]

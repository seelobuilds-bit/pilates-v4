import type { StudioFeatureDefinition } from "../types"

export const membershipsFeatures = [
  {
    key: "memberships.memberEndsPauseEarly",
    area: "memberships",
    type: "boolean",
    default: false,
    label: "Members can end a pause early",
    description:
      "Members see \"Restart now\" on a paused membership in their account, and can cancel a pause that hasn't started. Restarting takes the normal payment that day and starts a fresh period from that day. Staff can always do it from the customer's profile.",
    refs: ["RRF-022"],
  },
  {
    key: "memberships.autoReceiptEmails",
    area: "memberships",
    type: "boolean",
    default: false,
    label: "Email a receipt after every payment",
    description:
      "A few minutes after each card or wallet payment, the customer gets the studio's \"Payment received\" email with a link to their receipt. Starts from when this is switched on. Cash and other payments recorded by staff only get a receipt when staff send one. Staff can view and resend receipts, and customers see theirs in their account, whether this is on or off.",
    refs: ["RRF-026"],
  },
] as const satisfies readonly StudioFeatureDefinition[]

import type { StudioFeatureDefinition } from "../types"

export const staffFeatures = [
  {
    key: "staff.inboxFollowUp",
    area: "staff",
    type: "boolean",
    default: true,
    label: "Inbox follow-up tools",
    description: "The studio inbox shows which customers are waiting for a reply, who is following up and whether each conversation is open, waiting on the customer or done. Staff can record a reply sent outside CURRENT, and new messages appear without refreshing. Off keeps the inbox as it was.",
    refs: ["RRF-042"],
  },
  {
    key: "staff.instructorMessaging",
    area: "staff",
    type: "choice",
    default: "allClients",
    options: [
      { value: "allClients", label: "Any customer of the studio" },
      { value: "bookedClients", label: "Only customers who booked their classes" },
    ],
    label: "Who instructors can message",
    description: "Instructors read and reply to customer chats in the teacher inbox and the apps. Every customer has one conversation with the studio, shared by the owner and all instructors, and each message shows the name of the person who wrote it. Instructors never see customers of another studio.",
  },
  {
    key: "staff.vatRateEur",
    area: "staff",
    type: "choice",
    default: "none",
    options: [
      { value: "none", label: "Not set (no VAT shown)" },
      { value: "0", label: "0%" },
      { value: "9", label: "9%" },
      { value: "13.5", label: "13.5%" },
      { value: "23", label: "23%" },
    ],
    label: "VAT rate on euro sales",
    description: "Shown on the monthly export for the accountant as the VAT included in euro sales. Set it only after the studio's accountant has confirmed the rate.",
    refs: ["RRF-038"],
  },
  {
    key: "staff.vatRateGbp",
    area: "staff",
    type: "choice",
    default: "none",
    options: [
      { value: "none", label: "Not set (no VAT shown)" },
      { value: "0", label: "0%" },
      { value: "5", label: "5%" },
      { value: "20", label: "20%" },
    ],
    label: "VAT rate on sterling sales",
    description: "Shown on the monthly export for the accountant as the VAT included in sterling sales. Set it only after the studio's accountant has confirmed the rate.",
    refs: ["RRF-038"],
  },
] as const satisfies readonly StudioFeatureDefinition[]

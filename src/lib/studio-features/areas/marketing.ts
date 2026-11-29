import type { StudioFeatureDefinition } from "../types"

export const marketingFeatures = [
  {
    key: "marketing.salesAttributionDays",
    area: "marketing",
    type: "number",
    default: 7,
    min: 1,
    max: 30,
    unit: "days",
    label: "Count sales after an email for",
    description: "How many days after someone opens or clicks an email a purchase counts as following that email. Shown as \"Sales after this email\" on each campaign and automatic email.",
    refs: ["RRF-009"],
    planned: false,
  },
  {
    key: "marketing.fillQuietClasses",
    area: "marketing",
    type: "boolean",
    default: false,
    label: "Fill quiet classes",
    description: "Lets the studio use the \"Fill quiet classes\" automatic email: when an upcoming class is running low, the members who regularly come to that same class (same day, time and place) get an email with a link to book it. The studio still sets it up and switches it on under Marketing > Automations.",
  },
] as const satisfies readonly StudioFeatureDefinition[]

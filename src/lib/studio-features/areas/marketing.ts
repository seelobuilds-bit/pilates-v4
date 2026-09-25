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
    description: "How many days after someone opens or clicks an email a purchase counts as following that email.",
    refs: ["RRF-009"],
    planned: true,
  },
] as const satisfies readonly StudioFeatureDefinition[]

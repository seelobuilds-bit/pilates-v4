import type { StudioFeatureDefinition } from "../types"

export const membershipsFeatures = [
  {
    key: "memberships.memberEndsPauseEarly",
    area: "memberships",
    type: "boolean",
    default: false,
    label: "Members can end a pause early",
    description: "Members can restart a paused membership early from their account. Staff can always do it from the customer's profile.",
    refs: ["RRF-022"],
    planned: true,
  },
] as const satisfies readonly StudioFeatureDefinition[]

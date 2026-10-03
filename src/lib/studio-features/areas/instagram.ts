import type { StudioFeatureDefinition } from "../types"

export const instagramFeatures = [
  {
    key: "instagram.autoStories",
    area: "instagram",
    type: "boolean",
    default: false,
    label: "Auto stories",
    description: "Post a branded Instagram story, with no approval step, when a class meets the studio's own rules (for example under 40% full 24 hours before it starts). The studio sets the rules and turns them on under Marketing > Social > Auto stories, and needs its Instagram account connected.",
  },
] as const satisfies readonly StudioFeatureDefinition[]

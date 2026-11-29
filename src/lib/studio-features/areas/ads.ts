import type { StudioFeatureDefinition } from "../types"

export const adsFeatures = [
  {
    key: "ads.contentLibrary",
    area: "ads",
    type: "boolean",
    default: false,
    label: "Ads: clip library and edit plans",
    description: "Opens Marketing > Ads for the studio owner: upload raw video clips, have each one read and tagged once, and get edit plans (which clip opens, the order, the captions) to approve. Early version: nothing is sent to Facebook or Instagram and no money is spent. Needs the Claude key set up by CURRENT.",
  },
] as const satisfies readonly StudioFeatureDefinition[]

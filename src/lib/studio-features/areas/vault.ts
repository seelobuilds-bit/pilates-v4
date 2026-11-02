import type { StudioFeatureDefinition } from "../types"

export const vaultFeatures = [
  {
    key: "vault.smallerVideos",
    area: "vault",
    type: "boolean",
    default: false,
    label: "Smaller vault videos",
    description: "Make a smaller streaming copy (up to 1080p) of every uploaded vault video, and play that to members instead of the original. Existing videos are copied too, a few every 10 minutes. Until a copy is ready, or if one fails, members get the original as before. Needs the Mux keys set up by CURRENT.",
  },
] as const satisfies readonly StudioFeatureDefinition[]

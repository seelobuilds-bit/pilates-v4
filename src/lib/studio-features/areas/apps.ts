import type { StudioFeatureDefinition } from "../types"

// Switches for the studio's own phone apps (iPhone and Android).
export const appsFeatures = [
  {
    key: "apps.memberNewLook",
    area: "apps",
    type: "boolean",
    default: false,
    label: "New member app look",
    description: "Members see the new app: Home, Book, Shop and Profile tabs, booking in three taps, and a Shop with every membership and class pack. Needs the app update that includes it; older app versions keep the old look. Team (owner and instructor) screens do not change.",
  },
] as const satisfies readonly StudioFeatureDefinition[]

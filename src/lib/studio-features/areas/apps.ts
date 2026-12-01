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
  {
    key: "apps.staffNewLook",
    area: "apps",
    type: "boolean",
    default: false,
    label: "New team app look",
    description: "Owners and instructors see the new app: a Today screen with the day's classes, check-ins and takings, a faster class list with one-tap check-in, clearer figures and a Studio tab for everything else. Needs the app update that includes it; older app versions keep the old look. Member screens do not change.",
  },
] as const satisfies readonly StudioFeatureDefinition[]

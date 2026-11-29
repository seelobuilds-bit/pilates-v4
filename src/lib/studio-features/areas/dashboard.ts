import type { StudioFeatureDefinition } from "../types"

// The studio owner's left menu and home page. No database change needed.
export const dashboardFeatures = [
  {
    key: "dashboard.simpleMenu",
    area: "dashboard",
    type: "boolean",
    default: false,
    label: "New menu and home page",
    description:
      "The tidier left menu, grouped around the studio's day (Today, Classes & events, Memberships & offers, Clients, Marketing, Money, Team), with Memberships & packs and Offers & codes one click away, and the simpler home page with every icon in the studio's own colour. Every page stays at the same address. Off keeps the menu and home page exactly as they were.",
    refs: ["BAL-2026-11"],
  },
] as const satisfies readonly StudioFeatureDefinition[]

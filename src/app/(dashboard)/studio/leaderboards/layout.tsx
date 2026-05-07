import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function StudioLeaderboardsLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("leaderboardsEnabled")
  return children
}

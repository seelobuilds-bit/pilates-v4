import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function TeacherLeaderboardsLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("leaderboardsEnabled")
  return children
}

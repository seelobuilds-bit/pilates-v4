import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function StudioClassFlowsLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("classFlowsEnabled")
  return children
}

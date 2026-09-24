import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

// CURRENT switches the Task Tracker on or off per studio (HQ > Studios > Feature Visibility).
export default async function StudioTaskTrackerLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("taskTrackerEnabled")
  return children
}

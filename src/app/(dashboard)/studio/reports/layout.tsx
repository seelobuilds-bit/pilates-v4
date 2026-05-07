import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function StudioReportsLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("reportsEnabled")
  return children
}

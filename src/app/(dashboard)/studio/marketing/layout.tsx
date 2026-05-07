import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function StudioMarketingLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("marketingEnabled")
  return children
}

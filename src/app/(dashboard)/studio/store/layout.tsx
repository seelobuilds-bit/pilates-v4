import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function StudioStoreLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("storeEnabled")
  return children
}

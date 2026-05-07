import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function StudioFormsSettingsLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("formsEnabled")
  return children
}

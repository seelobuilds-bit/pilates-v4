import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function TeacherSocialLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("socialEnabled")
  return children
}

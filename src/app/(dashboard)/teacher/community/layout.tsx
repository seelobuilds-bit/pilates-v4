import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function TeacherCommunityLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("communityEnabled")
  return children
}

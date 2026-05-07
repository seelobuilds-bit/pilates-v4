import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function TeacherReportsLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("teacherReportsEnabled")
  return children
}

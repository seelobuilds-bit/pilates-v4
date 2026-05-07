import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function TeacherInboxLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("teacherInboxEnabled")
  return children
}

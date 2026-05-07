import type { ReactNode } from "react"
import { requireDashboardFeature } from "@/lib/dashboard-feature-guard"

export default async function TeacherVaultLayout({ children }: { children: ReactNode }) {
  await requireDashboardFeature("vaultEnabled")
  return children
}

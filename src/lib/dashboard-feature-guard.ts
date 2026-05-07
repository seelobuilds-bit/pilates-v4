import { notFound } from "next/navigation"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess, type StudioModuleAccess } from "@/modules/employees/module-access"

export async function requireDashboardFeature(feature: keyof StudioModuleAccess) {
  const session = await getSession()
  const studioId = session?.user?.studioId

  if (!studioId || (session.user.role !== "OWNER" && session.user.role !== "TEACHER")) {
    notFound()
  }

  const modules = await getStudioModuleAccess(studioId)
  if (modules[feature] === false) {
    notFound()
  }
}

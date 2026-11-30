import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

/**
 * For pages that only exist on the new look ("New menu and home page" switch): anyone whose studio
 * is on today's look is sent to the page that holds the same settings today.
 */
export async function requireNewDashboardLook(fallback: string) {
  const session = await getSession()
  const studioId = session?.user?.studioId
  if (!studioId || session?.user?.role !== "OWNER") redirect("/login")
  const on = await isStudioFeatureOn(studioId, "dashboard.simpleMenu").catch(() => false)
  if (!on) redirect(fallback)
}

import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { loadStudioTeachersOverview } from "@/lib/studio-teachers-overview"
import { TeachersOverviewView } from "@/components/studio/teachers-overview"

// Teachers: one list like the Classes and Locations pages (search, what they teach, where, the
// next 7 days and their next class), inactive teachers folded away underneath.
export default async function TeachersPage() {
  const session = await getSession()

  if (!session?.user?.studioId) {
    redirect("/login")
  }

  const rows = await loadStudioTeachersOverview(session.user.studioId)
  return <TeachersOverviewView rows={rows} />
}

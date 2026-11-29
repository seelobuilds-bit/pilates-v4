import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { loadStudioClassesOverview } from "@/lib/studio-classes-overview"
import { ClassesOverviewView } from "@/components/studio/classes-overview"

// Classes: two lists, "Classes" and "Events & pop-ups" (class types ticked "This is an event"),
// with search, and each event date's booking link one click away.
export default async function ClassesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>
}) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    redirect("/login")
  }

  const [overview, params] = await Promise.all([loadStudioClassesOverview(session.user.studioId), searchParams])
  const view = (Array.isArray(params.view) ? params.view[0] : params.view) === "events" ? "events" : "classes"

  return <ClassesOverviewView overview={overview} initialView={view} />
}

import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { loadStudioClassesOverview } from "@/lib/studio-classes-overview"
import { ClassesOverviewView } from "@/components/studio/classes-overview"
import { ClassesLegacyGrid } from "@/components/studio/classes-legacy-grid"

// Classes. With the "Events & pop-ups on the Classes page" switch on (timetable.eventsAndPopupsTab,
// off by default): two lists, "Classes" and "Events & pop-ups" (class types ticked "This is an
// event"), with search, and each event date's booking link one click away. Off: the card grid.
export default async function ClassesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>
}) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    redirect("/login")
  }

  const studioId = session.user.studioId
  if (!(await isStudioFeatureOn(studioId, "timetable.eventsAndPopupsTab"))) {
    return <ClassesLegacyGrid studioId={studioId} />
  }

  const [overview, params] = await Promise.all([loadStudioClassesOverview(studioId), searchParams])
  const view = (Array.isArray(params.view) ? params.view[0] : params.view) === "events" ? "events" : "classes"

  return <ClassesOverviewView overview={overview} initialView={view} />
}

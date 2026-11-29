import { redirect } from "next/navigation"
import { getSession } from "@/lib/session"
import { loadStudioLocationsOverview } from "@/lib/studio-locations-overview"
import { LocationsOverviewView } from "@/components/studio/locations-overview"

// Locations: one list like the Classes page (search, what runs there, who teaches there,
// the next 7 days), inactive studios folded away underneath.
export default async function LocationsPage() {
  const session = await getSession()

  if (!session?.user?.studioId) {
    redirect("/login")
  }

  const rows = await loadStudioLocationsOverview(session.user.studioId)
  return <LocationsOverviewView rows={rows} />
}

import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { SCHEDULE_BOOKED_NAMES_FEATURE } from "@/lib/studio-features/areas/timetable"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

export const dynamic = "force-dynamic"

// Only the switches the studio schedule page needs to draw its class cards
// (Settings: "Show who's booked on the schedule").
export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  return NextResponse.json(
    { showBookedNames: await isStudioFeatureOn(session.user.studioId, SCHEDULE_BOOKED_NAMES_FEATURE) },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  )
}

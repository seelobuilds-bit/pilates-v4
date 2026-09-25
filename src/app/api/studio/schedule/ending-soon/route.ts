import { NextResponse } from "next/server"
import { loadTimetableEndings } from "@/lib/class-series-server"
import { getSession } from "@/lib/session"
import { getStudioFeatureValue } from "@/lib/studio-features/store"

export const dynamic = "force-dynamic"

// Regular weekly classes, and whole timetables, that stop within the studio's
// warning window (Features & rules: "Warn before the timetable runs out").
export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const warnWeeks = await getStudioFeatureValue(session.user.studioId, "timetable.endWarningWeeks")
    return NextResponse.json(await loadTimetableEndings(session.user.studioId, warnWeeks))
  } catch (error) {
    console.error("Failed to check where the timetable ends:", error)
    return NextResponse.json({ error: "Failed to check the timetable" }, { status: 500 })
  }
}

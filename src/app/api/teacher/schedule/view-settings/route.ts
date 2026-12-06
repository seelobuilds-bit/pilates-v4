import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE, SCHEDULE_BOOKED_NAMES_FEATURE } from "@/lib/studio-features/areas/timetable"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

export const dynamic = "force-dynamic"

// Only the switches the instructor schedule needs (Features & rules:
// "Instructors see their own classes first", and Settings: "Show who's booked on the schedule" and
// "Instructors can see the whole studio's schedule").
export async function GET() {
  const session = await getSession()

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const teacher = await db.teacher.findUnique({
    where: { id: session.user.teacherId },
    select: { id: true, studioId: true },
  })
  if (!teacher) {
    return NextResponse.json({ error: "Teacher not found" }, { status: 404 })
  }

  return NextResponse.json({
    teacherId: teacher.id,
    ownClassesFirst: await isStudioFeatureOn(teacher.studioId, "timetable.instructorOwnClassesFirst"),
    showBookedNames: await isStudioFeatureOn(teacher.studioId, SCHEDULE_BOOKED_NAMES_FEATURE),
    canSeeWholeStudio: await isStudioFeatureOn(teacher.studioId, INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE),
  })
}

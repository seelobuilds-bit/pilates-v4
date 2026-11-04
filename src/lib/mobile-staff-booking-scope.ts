import { NextResponse } from "next/server"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { INSTRUCTOR_BOOKING_CHANGES_OFF_MESSAGE, instructorBookingChangesAllowed } from "@/lib/staff-booking-move"

// Who may cancel or move a client's booking from the apps: the studio owner for any class, or a
// teacher for their own classes when the studio has "Instructors can cancel and move clients" on.
export async function resolveMobileBookingChangeScope(authorization: string | null) {
  const auth = await resolveMobileStudioAuthContext(authorization)
  if (!auth.ok) {
    const message =
      auth.reason === "missing_token" ? "Missing bearer token" : auth.reason === "invalid_token" ? "Invalid token" : "Studio not found"
    return { ok: false as const, response: NextResponse.json({ error: message }, { status: 401 }) }
  }

  const { decoded, studio } = auth
  if (decoded.actorType !== "USER" || decoded.role === "CLIENT") {
    return { ok: false as const, response: NextResponse.json({ error: "Staff access required" }, { status: 403 }) }
  }
  if (decoded.role === "TEACHER") {
    if (!decoded.teacherId) {
      return {
        ok: false as const,
        response: NextResponse.json({ error: "Teacher account is missing teacher scope" }, { status: 403 }),
      }
    }
    if (!(await instructorBookingChangesAllowed(studio.id))) {
      return {
        ok: false as const,
        response: NextResponse.json({ error: INSTRUCTOR_BOOKING_CHANGES_OFF_MESSAGE }, { status: 403 }),
      }
    }
  }

  return {
    ok: true as const,
    studioId: studio.id,
    actorUserId: decoded.sub,
    allowedTeacherId: decoded.role === "TEACHER" ? decoded.teacherId || undefined : undefined,
    source: decoded.role === "TEACHER" ? ("teacher_schedule" as const) : ("studio_schedule" as const),
  }
}

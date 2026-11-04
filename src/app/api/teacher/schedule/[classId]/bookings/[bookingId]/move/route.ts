import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import {
  INSTRUCTOR_BOOKING_CHANGES_OFF_MESSAGE,
  instructorBookingChangesAllowed,
  listStaffMoveTargets,
  moveResultStatus,
  moveStaffClassBooking,
} from "@/lib/staff-booking-move"
import { announceOpenSpotToWaitlist } from "@/lib/waitlist-open-spot-announcement"

export const dynamic = "force-dynamic"

async function teacherScope() {
  const session = await getSession()
  if (!session?.user?.teacherId || !session.user.studioId || !session.user.id) return null
  return { teacherId: session.user.teacherId, studioId: session.user.studioId, userId: session.user.id }
}

// The instructor's own upcoming classes this client can be moved into.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ classId: string; bookingId: string }> }
) {
  const scope = await teacherScope()
  if (!scope) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!(await instructorBookingChangesAllowed(scope.studioId))) {
    return NextResponse.json({ error: INSTRUCTOR_BOOKING_CHANGES_OFF_MESSAGE }, { status: 403 })
  }

  try {
    const { classId, bookingId } = await params
    const result = await listStaffMoveTargets({
      studioId: scope.studioId,
      fromClassSessionId: classId,
      bookingId,
      allowedTeacherId: scope.teacherId,
    })
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store, max-age=0" } })
  } catch (error) {
    console.error("Failed to list classes to move a booking to:", error)
    return NextResponse.json({ error: "Failed to load classes" }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string; bookingId: string }> }
) {
  const scope = await teacherScope()
  if (!scope) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!(await instructorBookingChangesAllowed(scope.studioId))) {
    return NextResponse.json({ error: INSTRUCTOR_BOOKING_CHANGES_OFF_MESSAGE }, { status: 403 })
  }

  try {
    const { classId, bookingId } = await params
    const body = await request.json().catch(() => ({}))
    const toClassSessionId = typeof body?.toClassSessionId === "string" ? body.toClassSessionId.trim() : ""
    if (!toClassSessionId) return NextResponse.json({ error: "Choose a class to move them to" }, { status: 400 })

    const result = await moveStaffClassBooking({
      studioId: scope.studioId,
      actorUserId: scope.userId,
      fromClassSessionId: classId,
      bookingId,
      toClassSessionId,
      allowedTeacherId: scope.teacherId,
      source: "teacher_schedule",
    })

    if (result.kind !== "MOVED") {
      if (result.kind === "CANCELLED_CREDIT_KEPT" || result.kind === "CANCELLED_NO_CREDIT") {
        await announceOpenSpotToWaitlist({
          studioId: scope.studioId,
          classSessionId: classId,
          requestOrigin: request.nextUrl.origin,
        })
      }
      return NextResponse.json({ error: result.message, kind: result.kind }, { status: moveResultStatus(result) })
    }

    const waitlistNotifiedCount = await announceOpenSpotToWaitlist({
      studioId: scope.studioId,
      classSessionId: classId,
      requestOrigin: request.nextUrl.origin,
    })

    return NextResponse.json({
      success: true,
      fromBookingId: result.fromBookingId,
      toBookingId: result.toBookingId,
      waitlistNotifiedCount,
    })
  } catch (error) {
    console.error("Failed to move teacher booking:", error)
    return NextResponse.json({ error: "Failed to move booking" }, { status: 500 })
  }
}

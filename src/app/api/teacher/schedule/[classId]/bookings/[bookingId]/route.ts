import type { BookingStatus } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { resyncReviewRequestAutomationJobsForClient } from "@/lib/automation-jobs"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { cancelStaffClassBooking, staffCancelBookingErrorResponse } from "@/lib/staff-booking-cancellation"
import { INSTRUCTOR_BOOKING_CHANGES_OFF_MESSAGE, instructorBookingChangesAllowed } from "@/lib/staff-booking-move"
import { announceOpenSpotToWaitlist } from "@/lib/waitlist-open-spot-announcement"

const ATTENDANCE_STATUSES = new Set<BookingStatus>(["CONFIRMED", "COMPLETED", "NO_SHOW"])

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string; bookingId: string }> }
) {
  const session = await getSession()
  const { classId, bookingId } = await params

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json()
    const status = body.status as BookingStatus

    if (!ATTENDANCE_STATUSES.has(status)) {
      return NextResponse.json({ error: "Invalid booking status" }, { status: 400 })
    }

    const booking = await db.booking.findFirst({
      where: {
        id: bookingId,
        classSessionId: classId,
        status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW"] },
        classSession: {
          teacherId: session.user.teacherId,
        },
      },
      select: { id: true, clientId: true, studioId: true, status: true },
    })

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }

    // Guarded write: if the client cancelled a moment ago (and already has their credit
    // back), marking attendance must not bring the cancelled booking back to life.
    const attendanceUpdate = await db.booking.updateMany({
      where: { id: booking.id, status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW"] } },
      data: { status },
    })
    if (attendanceUpdate.count !== 1) {
      return NextResponse.json(
        { error: "This booking was just cancelled, so attendance was not changed. Refresh to see the latest list." },
        { status: 409 }
      )
    }

    const updatedBooking = await db.booking.findUniqueOrThrow({
      where: { id: booking.id },
      include: {
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            healthIssues: true,
            classNotes: true,
          },
        },
      },
    })

    if (booking.status !== status) {
      try {
        await resyncReviewRequestAutomationJobsForClient(booking.studioId, booking.clientId)
      } catch (automationError) {
        console.error("Failed to resync review request automations after attendance update:", automationError)
      }
    }

    return NextResponse.json(updatedBooking)
  } catch (error) {
    console.error("Failed to update class attendance:", error)
    return NextResponse.json({ error: "Failed to update attendance" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string; bookingId: string }> }
) {
  const session = await getSession()
  const { classId, bookingId } = await params

  if (!session?.user?.teacherId || !session.user.studioId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  if (!(await instructorBookingChangesAllowed(session.user.studioId))) {
    return NextResponse.json({ error: INSTRUCTOR_BOOKING_CHANGES_OFF_MESSAGE }, { status: 403 })
  }

  try {
    const result = await cancelStaffClassBooking({
      studioId: session.user.studioId,
      actorUserId: session.user.id,
      classSessionId: classId,
      bookingId,
      allowedTeacherId: session.user.teacherId,
      source: "teacher_schedule",
    })

    if (result.kind !== "CANCELLED") {
      const response = staffCancelBookingErrorResponse(result)
      return NextResponse.json({ error: response.error }, { status: response.status })
    }

    const waitlistNotifiedCount = await announceOpenSpotToWaitlist({
      studioId: session.user.studioId,
      classSessionId: classId,
      requestOrigin: request.nextUrl.origin,
    })

    return NextResponse.json({
      success: true,
      bookingId: result.bookingId,
      restoredCredit: result.restoredCredit,
      waitlistNotifiedCount,
    })
  } catch (error) {
    console.error("Failed to cancel teacher booking:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}

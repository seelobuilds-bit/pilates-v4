import type { BookingStatus } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { resyncReviewRequestAutomationJobsForClient } from "@/lib/automation-jobs"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { cancelStaffClassBooking, staffCancelBookingErrorResponse } from "@/lib/staff-booking-cancellation"

const ATTENDANCE_STATUSES = new Set<BookingStatus>(["CONFIRMED", "COMPLETED", "NO_SHOW"])

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string; bookingId: string }> }
) {
  const session = await getSession()
  const { classId, bookingId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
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
        studioId: session.user.studioId,
        status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW"] },
      },
      select: { id: true, clientId: true, studioId: true, status: true },
    })

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }

    const updatedBooking = await db.booking.update({
      where: { id: booking.id },
      data: { status },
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

  if (!session?.user?.studioId || !session.user.id || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const result = await cancelStaffClassBooking({
      studioId: session.user.studioId,
      actorUserId: session.user.id,
      classSessionId: classId,
      bookingId,
      source: "studio_schedule",
    })

    if (result.kind !== "CANCELLED") {
      const response = staffCancelBookingErrorResponse(result)
      return NextResponse.json({ error: response.error }, { status: response.status })
    }

    return NextResponse.json({
      success: true,
      bookingId: result.bookingId,
      restoredCredit: result.restoredCredit,
    })
  } catch (error) {
    console.error("Failed to cancel studio booking:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}

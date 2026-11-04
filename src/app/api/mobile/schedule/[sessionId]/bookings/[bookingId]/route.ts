import { BookingStatus } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { resyncReviewRequestAutomationJobsForClient } from "@/lib/automation-jobs"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { resolveMobileBookingChangeScope } from "@/lib/mobile-staff-booking-scope"
import { cancelStaffClassBooking, staffCancelBookingErrorResponse } from "@/lib/staff-booking-cancellation"
import { announceOpenSpotToWaitlist } from "@/lib/waitlist-open-spot-announcement"

const attendanceUpdateSchema = z.object({
  status: z.enum(["CONFIRMED", "COMPLETED", "NO_SHOW"]),
})

const MUTABLE_ATTENDANCE_STATUSES: BookingStatus[] = ["CONFIRMED", "COMPLETED", "NO_SHOW"]

function authError(reason: "missing_token" | "invalid_token" | "studio_not_found") {
  switch (reason) {
    case "missing_token":
      return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
    case "invalid_token":
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    default:
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string; bookingId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      return authError(auth.reason)
    }

    const { decoded, studio } = auth
    if (decoded.actorType !== "USER" || decoded.role === "CLIENT") {
      return NextResponse.json({ error: "Staff access required" }, { status: 403 })
    }
    if (decoded.role === "TEACHER" && !decoded.teacherId) {
      return NextResponse.json({ error: "Teacher account is missing teacher scope" }, { status: 403 })
    }

    const body = await request.json().catch(() => null)
    const parsed = attendanceUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid attendance status" }, { status: 400 })
    }

    const { sessionId, bookingId } = await params
    const booking = await db.booking.findFirst({
      where: {
        id: bookingId,
        classSessionId: sessionId,
        studioId: studio.id,
        status: { in: MUTABLE_ATTENDANCE_STATUSES },
        ...(decoded.role === "TEACHER"
          ? { classSession: { teacherId: decoded.teacherId! } }
          : {}),
      },
      select: {
        id: true,
        clientId: true,
        studioId: true,
        status: true,
      },
    })

    if (!booking) {
      return NextResponse.json({ error: "Booking not found in your schedule scope" }, { status: 404 })
    }

    const mutation = await db.booking.updateMany({
      where: {
        id: booking.id,
        status: booking.status,
      },
      data: { status: parsed.data.status },
    })

    if (mutation.count !== 1) {
      return NextResponse.json(
        { error: "Attendance changed while this request was in progress. Refresh and try again." },
        { status: 409 }
      )
    }

    if (booking.status !== parsed.data.status) {
      try {
        await resyncReviewRequestAutomationJobsForClient(booking.studioId, booking.clientId)
      } catch (automationError) {
        console.error("Failed to resync review request automations after mobile attendance update:", automationError)
      }
    }

    return NextResponse.json({
      bookingId: booking.id,
      status: parsed.data.status,
    })
  } catch (error) {
    console.error("Mobile attendance update error:", error)
    return NextResponse.json({ error: "Failed to update attendance" }, { status: 500 })
  }
}

// Take a client out of a class from the app. Same staff removal as the website: the class credit
// goes back to the client; a card payment is not refunded automatically.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string; bookingId: string }> }
) {
  try {
    const scope = await resolveMobileBookingChangeScope(request.headers.get("authorization"))
    if (!scope.ok) return scope.response

    const { sessionId, bookingId } = await params
    const result = await cancelStaffClassBooking({
      studioId: scope.studioId,
      actorUserId: scope.actorUserId,
      classSessionId: sessionId,
      bookingId,
      allowedTeacherId: scope.allowedTeacherId,
      source: scope.source,
    })

    if (result.kind !== "CANCELLED") {
      const response = staffCancelBookingErrorResponse(result)
      return NextResponse.json({ error: response.error }, { status: response.status })
    }

    const waitlistNotifiedCount = await announceOpenSpotToWaitlist({
      studioId: scope.studioId,
      classSessionId: sessionId,
      requestOrigin: request.nextUrl.origin,
    })

    return NextResponse.json({
      success: true,
      bookingId: result.bookingId,
      restoredCredit: result.restoredCredit,
      waitlistNotifiedCount,
      message: result.restoredCredit ? "Booking cancelled and the credit was given back." : "Booking cancelled.",
    })
  } catch (error) {
    console.error("Mobile staff cancel booking error:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}

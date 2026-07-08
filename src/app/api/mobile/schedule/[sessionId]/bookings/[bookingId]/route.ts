import { BookingStatus } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { cancelStaffClassBooking, staffCancelBookingErrorResponse } from "@/lib/staff-booking-cancellation"

const ATTENDANCE_STATUSES = new Set<BookingStatus>(["CONFIRMED", "COMPLETED", "NO_SHOW"])

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string; bookingId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    const decoded = auth.decoded
    if (decoded.role !== "OWNER" && decoded.role !== "TEACHER") {
      return NextResponse.json({ error: "Owner or teacher access required" }, { status: 403 })
    }
    if (decoded.role === "TEACHER" && !decoded.teacherId) {
      return NextResponse.json({ error: "Teacher account is missing teacher scope" }, { status: 403 })
    }
    const teacherId = decoded.role === "TEACHER" ? decoded.teacherId : null

    const { sessionId, bookingId } = await params
    const body = (await request.json().catch(() => null)) as { status?: unknown } | null
    const status = typeof body?.status === "string" ? (body.status as BookingStatus) : null
    if (!status || !ATTENDANCE_STATUSES.has(status)) {
      return NextResponse.json({ error: "Invalid attendance status" }, { status: 400 })
    }

    const booking = await db.booking.updateMany({
      where: {
        id: bookingId,
        studioId: auth.studio.id,
        classSessionId: sessionId,
        // Teacher scope: classSession: { teacherId: decoded.teacherId }
        ...(teacherId ? { classSession: { teacherId } } : {}),
      },
      data: { status },
    })

    if (booking.count === 0) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }

    return NextResponse.json({ success: true, status })
  } catch (error) {
    console.error("Mobile attendance update error:", error)
    return NextResponse.json({ error: "Failed to update attendance" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string; bookingId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    const decoded = auth.decoded
    if (decoded.role !== "OWNER" && decoded.role !== "TEACHER") {
      return NextResponse.json({ error: "Owner or teacher access required" }, { status: 403 })
    }
    if (decoded.role === "TEACHER" && !decoded.teacherId) {
      return NextResponse.json({ error: "Teacher account is missing teacher scope" }, { status: 403 })
    }

    const { sessionId, bookingId } = await params
    const result = await cancelStaffClassBooking({
      studioId: auth.studio.id,
      actorUserId: decoded.sub,
      classSessionId: sessionId,
      bookingId,
      allowedTeacherId: decoded.role === "TEACHER" ? decoded.teacherId || undefined : undefined,
      source: decoded.role === "TEACHER" ? "teacher_schedule" : "studio_schedule",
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
    console.error("Mobile staff booking cancellation error:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}

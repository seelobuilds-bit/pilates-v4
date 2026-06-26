import type { BookingStatus } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"

const ATTENDANCE_STATUSES = new Set<BookingStatus>(["CONFIRMED", "COMPLETED", "NO_SHOW"])

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string; bookingId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    if (decoded.role !== "OWNER" && decoded.role !== "TEACHER") {
      return NextResponse.json({ error: "Only owners and teachers can update attendance" }, { status: 403 })
    }

    if (decoded.role === "TEACHER" && !decoded.teacherId) {
      return NextResponse.json({ error: "Teacher account is missing teacher scope" }, { status: 403 })
    }

    const { sessionId, bookingId } = await params
    const body = await request.json().catch(() => ({}))
    const status = body.status as BookingStatus

    if (!ATTENDANCE_STATUSES.has(status)) {
      return NextResponse.json({ error: "Invalid booking status" }, { status: 400 })
    }

    const booking = await db.booking.findFirst({
      where: {
        id: bookingId,
        classSessionId: sessionId,
        studioId: auth.studio.id,
        status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW"] },
        ...(decoded.role === "TEACHER" && decoded.teacherId
          ? { classSession: { teacherId: decoded.teacherId } }
          : {}),
      },
      select: { id: true },
    })

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }

    const updatedBooking = await db.booking.update({
      where: { id: booking.id },
      data: { status },
      select: {
        id: true,
        status: true,
        paidAmount: true,
        createdAt: true,
        cancelledAt: true,
        client: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
    })

    return NextResponse.json({
      id: updatedBooking.id,
      status: updatedBooking.status,
      paidAmount: updatedBooking.paidAmount,
      createdAt: updatedBooking.createdAt.toISOString(),
      cancelledAt: updatedBooking.cancelledAt?.toISOString() || null,
      client: updatedBooking.client,
    })
  } catch (error) {
    console.error("Mobile schedule attendance update error:", error)
    return NextResponse.json({ error: "Failed to update attendance" }, { status: 500 })
  }
}

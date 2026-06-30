import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { addStaffClassBooking, staffBookingErrorResponse } from "@/lib/staff-class-booking"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const session = await getSession()
  const { clientId } = await params

  if (!session?.user?.teacherId || !session.user.studioId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json().catch(() => ({}))
    const classSessionId = typeof body?.classSessionId === "string" ? body.classSessionId.trim() : ""
    if (!classSessionId) {
      return NextResponse.json({ error: "Select a class" }, { status: 400 })
    }

    const hasTeacherClientAccess = await db.booking.findFirst({
      where: {
        clientId,
        studioId: session.user.studioId,
        classSession: {
          teacherId: session.user.teacherId,
        },
      },
      select: { id: true },
    })

    if (!hasTeacherClientAccess) {
      return NextResponse.json(
        { error: "You can only book clients who have booked your classes" },
        { status: 403 }
      )
    }

    const result = await addStaffClassBooking({
      studioId: session.user.studioId,
      actorUserId: session.user.id,
      classSessionId,
      fixedClientId: clientId,
      allowedTeacherId: session.user.teacherId,
      body,
      allowedModes: ["existing_external", "existing_card", "existing_credit", "existing_comp"],
      source: "teacher_schedule",
    })

    if (result.kind !== "BOOKED") {
      const response = staffBookingErrorResponse(result)
      return NextResponse.json({ error: response.error }, { status: response.status })
    }

    return NextResponse.json({ success: true, booking: result.booking })
  } catch (error) {
    console.error("Failed to add teacher client booking:", error)
    return NextResponse.json({ error: "Failed to add booking" }, { status: 500 })
  }
}

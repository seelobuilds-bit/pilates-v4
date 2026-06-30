import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { addStaffClassBooking, staffBookingErrorResponse } from "@/lib/staff-class-booking"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.teacherId || !session.user.studioId || !session.user.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json().catch(() => ({}))
    const result = await addStaffClassBooking({
      studioId: session.user.studioId,
      actorUserId: session.user.id,
      classSessionId: classId,
      allowedTeacherId: session.user.teacherId,
      body,
      allowedModes: [
        "existing_external",
        "existing_card",
        "existing_credit",
        "existing_comp",
        "guest",
        "create_client",
      ],
      source: "teacher_schedule",
    })

    if (result.kind !== "BOOKED") {
      const response = staffBookingErrorResponse(result)
      return NextResponse.json({ error: response.error }, { status: response.status })
    }

    return NextResponse.json({ success: true, booking: result.booking })
  } catch (error) {
    console.error("Failed to add teacher booking:", error)
    return NextResponse.json({ error: "Failed to add booking" }, { status: 500 })
  }
}

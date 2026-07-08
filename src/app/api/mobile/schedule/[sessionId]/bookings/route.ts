import { NextRequest, NextResponse } from "next/server"
import { addStaffClassBooking, staffBookingErrorResponse } from "@/lib/staff-class-booking"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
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

    const { sessionId } = await params
    const body = await request.json().catch(() => ({}))
    const result = await addStaffClassBooking({
      studioId: auth.studio.id,
      actorUserId: decoded.sub,
      classSessionId: sessionId,
      allowedTeacherId: decoded.role === "TEACHER" ? decoded.teacherId || undefined : undefined,
      body,
      allowedModes: [
        "existing_external",
        "existing_card",
        "existing_credit",
        "existing_comp",
        "guest",
        "create_client",
      ],
      source: decoded.role === "TEACHER" ? "teacher_schedule" : "studio_schedule",
    })

    if (result.kind !== "BOOKED") {
      const response = staffBookingErrorResponse(result)
      return NextResponse.json({ error: response.error }, { status: response.status })
    }

    return NextResponse.json({ success: true, booking: result.booking })
  } catch (error) {
    console.error("Mobile staff booking create error:", error)
    return NextResponse.json({ error: "Failed to add booking" }, { status: 500 })
  }
}

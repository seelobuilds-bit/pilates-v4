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

  if (!session?.user?.studioId || !session.user.id || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json().catch(() => ({}))
    const classSessionId = typeof body?.classSessionId === "string" ? body.classSessionId.trim() : ""
    if (!classSessionId) {
      return NextResponse.json({ error: "Select a class" }, { status: 400 })
    }

    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: session.user.studioId,
        isActive: true,
      },
      select: { id: true },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const result = await addStaffClassBooking({
      studioId: session.user.studioId,
      actorUserId: session.user.id,
      classSessionId,
      fixedClientId: client.id,
      body,
      allowedModes: ["existing_external", "existing_card", "existing_credit", "existing_comp"],
      source: "studio_client_profile",
    })

    if (result.kind !== "BOOKED") {
      const response = staffBookingErrorResponse(result)
      return NextResponse.json({ error: response.error }, { status: response.status })
    }

    return NextResponse.json({ success: true, booking: result.booking })
  } catch (error) {
    console.error("Failed to add client profile booking:", error)
    return NextResponse.json({ error: "Failed to add booking" }, { status: 500 })
  }
}

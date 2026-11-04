import { NextRequest, NextResponse } from "next/server"
import { resolveMobileBookingChangeScope } from "@/lib/mobile-staff-booking-scope"
import { listStaffMoveTargets, moveResultStatus, moveStaffClassBooking } from "@/lib/staff-booking-move"
import { announceOpenSpotToWaitlist } from "@/lib/waitlist-open-spot-announcement"

export const dynamic = "force-dynamic"

// Classes this client can be moved into (a teacher's own upcoming classes with space).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string; bookingId: string }> }
) {
  try {
    const scope = await resolveMobileBookingChangeScope(request.headers.get("authorization"))
    if (!scope.ok) return scope.response

    const { sessionId, bookingId } = await params
    const result = await listStaffMoveTargets({
      studioId: scope.studioId,
      fromClassSessionId: sessionId,
      bookingId,
      allowedTeacherId: scope.allowedTeacherId,
    })
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store, max-age=0" } })
  } catch (error) {
    console.error("Mobile move targets error:", error)
    return NextResponse.json({ error: "Failed to load classes" }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string; bookingId: string }> }
) {
  try {
    const scope = await resolveMobileBookingChangeScope(request.headers.get("authorization"))
    if (!scope.ok) return scope.response

    const { sessionId, bookingId } = await params
    const body = await request.json().catch(() => ({}))
    const toClassSessionId = typeof body?.toClassSessionId === "string" ? body.toClassSessionId.trim() : ""
    if (!toClassSessionId) return NextResponse.json({ error: "Choose a class to move them to" }, { status: 400 })

    const result = await moveStaffClassBooking({
      studioId: scope.studioId,
      actorUserId: scope.actorUserId,
      fromClassSessionId: sessionId,
      bookingId,
      toClassSessionId,
      allowedTeacherId: scope.allowedTeacherId,
      source: scope.source,
    })

    if (result.kind !== "MOVED") {
      if (result.kind === "CANCELLED_CREDIT_KEPT" || result.kind === "CANCELLED_NO_CREDIT") {
        await announceOpenSpotToWaitlist({ studioId: scope.studioId, classSessionId: sessionId, requestOrigin: request.nextUrl.origin })
      }
      return NextResponse.json({ error: result.message, kind: result.kind }, { status: moveResultStatus(result) })
    }

    await announceOpenSpotToWaitlist({ studioId: scope.studioId, classSessionId: sessionId, requestOrigin: request.nextUrl.origin })
    return NextResponse.json({
      success: true,
      fromBookingId: result.fromBookingId,
      toBookingId: result.toBookingId,
      message: "Moved to the new class with the same credit.",
    })
  } catch (error) {
    console.error("Mobile move booking error:", error)
    return NextResponse.json({ error: "Failed to move booking" }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { pauseClientBookingPlan } from "@/lib/client-booking-plans"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json().catch(() => null) as {
      bookingPlanId?: unknown
      periodOffset?: unknown
    } | null
    const bookingPlanId = typeof body?.bookingPlanId === "string" ? body.bookingPlanId : ""
    const rawPeriodOffset = Number(body?.periodOffset ?? 0)
    const periodOffset = Number.isFinite(rawPeriodOffset) ? Math.max(0, Math.min(1, Math.trunc(rawPeriodOffset))) : 0

    if (!bookingPlanId) {
      return NextResponse.json({ error: "Membership ID required" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    const result = await pauseClientBookingPlan({
      planId: bookingPlanId,
      clientId: decoded.clientId,
      studioId: studio.id,
      periodOffset,
    })

    if (!result.ok) {
      if (result.code === "not_found") {
        return NextResponse.json({ error: "Membership not found" }, { status: 404 })
      }
      if (result.code === "not_active") {
        return NextResponse.json({ error: "Only active auto-renewing memberships can be paused" }, { status: 400 })
      }
      return NextResponse.json({ error: "Membership billing period could not be calculated" }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      message: result.message,
      pause: result.pause,
      cancelledFutureBookings: result.cancelledFutureBookings,
    })
  } catch (error) {
    console.error("Error pausing membership:", error)
    return NextResponse.json({ error: "Failed to pause membership" }, { status: 500 })
  }
}

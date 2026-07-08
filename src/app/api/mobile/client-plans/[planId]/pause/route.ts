import { NextRequest, NextResponse } from "next/server"
import { pauseClientBookingPlan } from "@/lib/client-booking-plans"
import { resolveMobileTokenContext } from "@/lib/mobile-auth-context"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ planId: string }> }
) {
  try {
    const auth = resolveMobileTokenContext(request.headers.get("authorization"))
    if (!auth.ok || auth.decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Client session required" }, { status: 401 })
    }

    const body = (await request.json().catch(() => null)) as { periodOffset?: unknown } | null
    const rawPeriodOffset = Number(body?.periodOffset ?? 0)
    const periodOffset = Number.isFinite(rawPeriodOffset) ? Math.max(0, Math.min(1, Math.trunc(rawPeriodOffset))) : 0
    const decoded = auth.decoded
    const { planId } = await params
    const clientId = decoded.clientId || decoded.sub

    const result = await pauseClientBookingPlan({
      planId,
      clientId,
      studioId: decoded.studioId,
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
    console.error("Mobile client plan pause error:", error)
    return NextResponse.json({ error: "Failed to pause membership" }, { status: 500 })
  }
}

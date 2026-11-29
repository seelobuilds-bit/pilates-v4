import { NextRequest, NextResponse } from "next/server"
import { cancelClientBookingPlan } from "@/lib/client-booking-plans"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { ProviderBookingPlanSubscriptionCancellationError, bookingPlanCancellationPublicMessage } from "@/lib/payments/provider-booking-plan-subscription-cancellation"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ planId: string }> }
) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok || auth.decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Client session required" }, { status: 401 })
    }

    const decoded = auth.decoded
    const { planId } = await params
    const clientId = decoded.clientId || decoded.sub

    const result = await cancelClientBookingPlan({
      planId,
      clientId,
      studioId: decoded.studioId,
    })

    if (!result.ok) {
      return NextResponse.json({ error: "Booking plan not found" }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      alreadyCancelled: result.alreadyCancelled,
      message: result.message,
      accessUntil: result.accessUntil,
    })
  } catch (error) {
    if (error instanceof ProviderBookingPlanSubscriptionCancellationError) {
      return NextResponse.json(
        {
          error: bookingPlanCancellationPublicMessage(error, "member"),
          code: error.code,
          manualReviewRequired:
            error.code !== "PROVIDER_BOOKING_PLAN_NOT_FOUND",
        },
        {
          status:
            error.code === "PROVIDER_BOOKING_PLAN_NOT_FOUND" ? 404 : 409,
        }
      )
    }
    console.error("Mobile client plan cancel error:", error)
    return NextResponse.json({ error: "Failed to cancel class plan" }, { status: 500 })
  }
}

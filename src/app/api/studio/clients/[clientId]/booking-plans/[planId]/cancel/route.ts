import { NextResponse } from "next/server"
import { cancelClientBookingPlan } from "@/lib/client-booking-plans"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { ProviderBookingPlanSubscriptionCancellationError, bookingPlanCancellationPublicMessage } from "@/lib/payments/provider-booking-plan-subscription-cancellation"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ clientId: string; planId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.studioId || !session.user.id || (session.user.role !== "OWNER" && session.user.role !== "TEACHER")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId, planId } = await params

    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: session.user.studioId,
      },
      select: { id: true },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    if (session.user.role === "TEACHER") {
      if (!session.user.teacherId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
      }

      const hasBooking = await db.booking.findFirst({
        where: {
          studioId: session.user.studioId,
          clientId,
          classSession: {
            teacherId: session.user.teacherId,
          },
        },
        select: { id: true },
      })

      if (!hasBooking) {
        return NextResponse.json(
          { error: "You can only cancel plans for clients who have booked your classes" },
          { status: 403 }
        )
      }
    }

    const result = await cancelClientBookingPlan({
      planId,
      clientId,
      studioId: session.user.studioId,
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
          error: bookingPlanCancellationPublicMessage(error, "staff"),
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
    console.error("Failed to cancel client booking plan:", error)
    return NextResponse.json({ error: "Failed to cancel plan" }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { sendMobilePushNotification } from "@/lib/mobile-push"
import { scheduleAutomationJobsForBookingCancelled } from "@/lib/automation-jobs"

function formatStartTime(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(value)
}

export async function POST(request: NextRequest) {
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

    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Only clients can cancel bookings" }, { status: 403 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: { id: true, subdomain: true, ownerId: true },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const bookingId = String(body?.bookingId || "").trim()

    if (!bookingId) {
      return NextResponse.json({ error: "bookingId is required" }, { status: 400 })
    }

    const clientId = decoded.clientId || decoded.sub

    const booking = await db.booking.findFirst({
      where: {
        id: bookingId,
        studioId: studio.id,
        clientId,
      },
      select: {
        id: true,
        status: true,
        paidAmount: true,
        paymentId: true,
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        classSession: {
          select: {
            id: true,
            startTime: true,
            classType: {
              select: {
                name: true,
              },
            },
            teacher: {
              select: {
                userId: true,
              },
            },
          },
        },
      },
    })

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 })
    }

    if (booking.status === "CANCELLED") {
      return NextResponse.json({ success: true, bookingId: booking.id, status: booking.status })
    }

    if (booking.classSession.startTime < new Date()) {
      return NextResponse.json({ error: "Cannot cancel a past class booking" }, { status: 400 })
    }

    const shouldRestoreCredit = !booking.paymentId && (booking.paidAmount || 0) > 0
    const cancelled = await db.$transaction(async (tx) => {
      const updatedBooking = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason: shouldRestoreCredit
            ? "Cancelled via mobile app; class credit restored"
            : "Cancelled via mobile app",
        },
        select: {
          id: true,
          status: true,
        },
      })

      if (shouldRestoreCredit) {
        await tx.client.update({
          where: { id: clientId },
          data: {
            credits: {
              increment: 1,
            },
          },
        })
      }

      return updatedBooking
    })

    try {
      const targetUserIds = Array.from(new Set([studio.ownerId, booking.classSession.teacher.userId]))
      await sendMobilePushNotification({
        studioId: studio.id,
        userIds: targetUserIds,
        category: "BOOKINGS",
        title: "Booking cancelled",
        body: `${booking.client.firstName} ${booking.client.lastName} cancelled ${booking.classSession.classType.name} (${formatStartTime(booking.classSession.startTime)})`,
        data: {
          type: "mobile_booking_cancelled",
          bookingId: cancelled.id,
          classSessionId: booking.classSession.id,
          clientId: booking.client.id,
        },
      })
    } catch (pushError) {
      console.error("Mobile booking cancellation push failed:", pushError)
    }

    void scheduleAutomationJobsForBookingCancelled(cancelled.id).catch((automationError) => {
      console.error("Failed to schedule mobile cancellation automation jobs:", automationError)
    })

    return NextResponse.json({
      success: true,
      bookingId: cancelled.id,
      status: cancelled.status,
      creditRestored: shouldRestoreCredit,
    })
  } catch (error) {
    console.error("Mobile schedule cancel error:", error)
    return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 })
  }
}

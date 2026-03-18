import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import {
  DEFAULT_FREE_CANCELLATION_WINDOW_HOURS,
  getNonRefundableCancellationHours,
  resolveCancellationPolicy,
} from "@/lib/cancellation-policy"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: {
        id: true,
        nonRefundableCancellationHours: true,
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const decoded = await verifyClientTokenFromRequest(request, subdomain)

    if (!decoded) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
    }

    if (decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Invalid token" }, { status: 401 })
    }

    const bookings = await db.booking.findMany({
      where: {
        clientId: decoded.clientId,
        studioId: studio.id
      },
      include: {
        classSession: {
          include: {
            classType: true,
            teacher: { include: { user: true } },
            location: true
          }
        }
      },
      orderBy: { createdAt: "desc" }
    })

    // Add cancellation policy info to each booking
    const bookingsWithPolicy = bookings.map(booking => {
      const classStartTime = new Date(booking.classSession.startTime)
      const now = new Date()
      const hoursUntilClass = (classStartTime.getTime() - now.getTime()) / (1000 * 60 * 60)
      
      let canCancel = false
      let cancellationInfo = ""
      
      if (booking.status === "CANCELLED") {
        cancellationInfo = "Already cancelled"
      } else if (classStartTime < now) {
        cancellationInfo = "Class has passed"
      } else {
        const policy = resolveCancellationPolicy(
          hoursUntilClass,
          getNonRefundableCancellationHours(studio.nonRefundableCancellationHours)
        )

        canCancel = true
        if (policy.type === "FREE") {
          cancellationInfo = `Free cancellation available (${DEFAULT_FREE_CANCELLATION_WINDOW_HOURS}+ hours)`
        } else if (policy.type === "LATE") {
          cancellationInfo = "Late cancellation - 50% fee applies"
        } else {
          cancellationInfo = "No refund available"
        }
      }

      return {
        ...booking,
        canCancel,
        cancellationInfo,
        hoursUntilClass: Math.round(hoursUntilClass * 10) / 10
      }
    })

    return NextResponse.json(bookingsWithPolicy)
  } catch {
    return NextResponse.json({ error: "Failed to fetch bookings" }, { status: 500 })
  }
}

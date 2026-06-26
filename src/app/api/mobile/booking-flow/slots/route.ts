import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { lockClassSession } from "@/lib/db-locks"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import {
  getZonedDayRangeUtc,
  isDateOnly,
  resolveLocationTimeZone,
  resolveStudioTimeZone,
} from "@/lib/timezone"
import { getClassAvailabilityWithWaitlist, processWaitlistQueue } from "@/lib/waitlist"

export const dynamic = "force-dynamic"

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      if (auth.reason === "invalid_token") return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    if (decoded.role !== "CLIENT") {
      return NextResponse.json({ error: "Only clients can access booking slots" }, { status: 403 })
    }

    const searchParams = request.nextUrl.searchParams
    const locationId = searchParams.get("locationId")
    const classTypeId = searchParams.get("classTypeId")
    const teacherId = searchParams.get("teacherId")
    const date = searchParams.get("date")

    if (!locationId || !classTypeId || !date) {
      return NextResponse.json({ error: "locationId, classTypeId, and date are required" }, { status: 400 })
    }
    if (!isDateOnly(date)) {
      return NextResponse.json({ error: "Invalid date. Use YYYY-MM-DD." }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studio.id },
      select: {
        id: true,
        subdomain: true,
        timezone: true,
        country: true,
      },
    })

    if (!studio || studio.subdomain !== auth.studio.subdomain) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const selectedLocation = await db.location.findFirst({
      where: { id: locationId, studioId: studio.id, isActive: true },
      select: { timezone: true },
    })
    if (!selectedLocation) {
      return NextResponse.json({ error: "Location not found" }, { status: 404 })
    }

    const studioTimeZone = resolveStudioTimeZone({
      studioTimeZone: studio.timezone,
      country: studio.country,
    })
    const slotTimeZone = resolveLocationTimeZone({
      locationTimeZone: selectedLocation.timezone,
      studioTimeZone,
      country: studio.country,
    })
    const selectedDayRange = getZonedDayRangeUtc(date, slotTimeZone)

    const sessions = await db.classSession.findMany({
      where: {
        studioId: studio.id,
        locationId,
        classTypeId,
        startTime: { gte: selectedDayRange.start, lte: selectedDayRange.end },
        ...(teacherId ? { teacherId } : {}),
      },
      include: {
        teacher: {
          include: {
            user: { select: { firstName: true, lastName: true } },
          },
        },
        classType: {
          select: {
            id: true,
            name: true,
            description: true,
            duration: true,
            price: true,
            bookingFlowConfig: true,
          },
        },
        location: {
          select: {
            id: true,
            name: true,
            timezone: true,
          },
        },
        _count: {
          select: {
            bookings: {
              where: { status: { in: ["CONFIRMED", "PENDING"] } },
            },
          },
        },
      },
      orderBy: { startTime: "asc" },
      take: 40,
    })

    const rows = await Promise.all(
      sessions.map(async (session) => {
        const result = await db.$transaction(async (tx) => {
          await lockClassSession(tx, session.id)
          await processWaitlistQueue(tx, {
            classSessionId: session.id,
            studioId: studio.id,
          })
          const availability = await getClassAvailabilityWithWaitlist(tx, session.id)
          const waitlistCount = await tx.waitlist.count({
            where: {
              classSessionId: session.id,
              status: "WAITING",
            },
          })

          return { availability, waitlistCount }
        })

        const spotsLeft = result.availability?.spotsLeft ?? Math.max(0, session.capacity - session._count.bookings)
        const isFull = result.availability?.isFull ?? spotsLeft <= 0
        return {
          id: session.id,
          startTime: session.startTime.toISOString(),
          endTime: session.endTime.toISOString(),
          timezone: session.timezone || session.location.timezone,
          teacher: {
            id: session.teacher.id,
            firstName: session.teacher.user.firstName,
            lastName: session.teacher.user.lastName,
          },
          classType: session.classType,
          location: session.location,
          capacity: session.capacity,
          spotsLeft: Math.max(0, spotsLeft),
          isFull,
          waitlistCount: result.waitlistCount,
          canJoinWaitlist: isFull,
        }
      })
    )

    return NextResponse.json(rows)
  } catch (error) {
    console.error("Mobile booking flow slots error:", error)
    return NextResponse.json({ error: "Failed to load booking slots" }, { status: 500 })
  }
}

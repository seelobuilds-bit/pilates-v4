import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { fetchStudioClassTypes } from "@/lib/studio-directory-query"
import { sanitizeClassBookingFlowOverrideInput } from "@/lib/booking-flow-config"
import { forgetHiddenEventClassTypeIds } from "@/lib/class-event-visibility"

function toJsonField(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null || value === undefined
    ? Prisma.JsonNull
    : (value as Prisma.InputJsonValue)
}

const ACTIVE_BOOKING_STATUSES = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] as const

export async function GET(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const includeInactive = request.nextUrl.searchParams.get("includeInactive") === "true"
  const classTypes = await fetchStudioClassTypes(auth.studioId, { includeInactive })
  const classTypeIds = classTypes.map((classType) => classType.id)

  if (classTypeIds.length === 0) {
    return NextResponse.json([])
  }

  const now = new Date()
  const [sessionCounts, upcomingCounts, activeBookingCounts] = await Promise.all([
    db.classSession.groupBy({
      by: ["classTypeId"],
      where: { studioId: auth.studioId, classTypeId: { in: classTypeIds } },
      _count: { _all: true },
    }),
    db.classSession.groupBy({
      by: ["classTypeId"],
      where: { studioId: auth.studioId, classTypeId: { in: classTypeIds }, startTime: { gte: now } },
      _count: { _all: true },
    }),
    db.booking.groupBy({
      by: ["classSessionId"],
      where: {
        studioId: auth.studioId,
        status: { in: [...ACTIVE_BOOKING_STATUSES] },
        classSession: { classTypeId: { in: classTypeIds } },
      },
      _count: { _all: true },
    }),
  ])

  const totalSessionsByClassTypeId = new Map(sessionCounts.map((item) => [item.classTypeId, item._count._all]))
  const upcomingSessionsByClassTypeId = new Map(upcomingCounts.map((item) => [item.classTypeId, item._count._all]))
  const classSessionClassTypes = await db.classSession.findMany({
    where: { studioId: auth.studioId, classTypeId: { in: classTypeIds } },
    select: { id: true, classTypeId: true },
  })
  const classTypeIdBySessionId = new Map(classSessionClassTypes.map((session) => [session.id, session.classTypeId]))
  const activeBookingsByClassTypeId = new Map<string, number>()
  for (const bookingCount of activeBookingCounts) {
    const classTypeId = classTypeIdBySessionId.get(bookingCount.classSessionId)
    if (!classTypeId) continue
    activeBookingsByClassTypeId.set(
      classTypeId,
      (activeBookingsByClassTypeId.get(classTypeId) || 0) + bookingCount._count._all
    )
  }

  return NextResponse.json(
    classTypes.map((classType) => ({
      ...classType,
      lifecycleCounts: {
        totalSessions: totalSessionsByClassTypeId.get(classType.id) || 0,
        upcomingSessions: upcomingSessionsByClassTypeId.get(classType.id) || 0,
        activeBookings: activeBookingsByClassTypeId.get(classType.id) || 0,
      },
    }))
  )
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  try {
    const body = await request.json()
    const { name, description, duration, capacity, price, bookingFlowConfig } = body

    const classType = await db.classType.create({
      data: {
        name,
        description,
        duration,
        capacity,
        price,
        studioId: auth.studioId,
        bookingFlowConfig: toJsonField(sanitizeClassBookingFlowOverrideInput(bookingFlowConfig)),
      }
    })
    // A new event (Schedule > Add pop-up / event) may need leaving off the normal timetable straight away.
    forgetHiddenEventClassTypeIds(auth.studioId)

    return NextResponse.json(classType)
  } catch (error) {
    console.error("Failed to create class type:", error)
    return NextResponse.json({ error: "Failed to create class type" }, { status: 500 })
  }
}

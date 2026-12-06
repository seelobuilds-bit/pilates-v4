import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildScheduleClientAlertCounts } from "@/lib/schedule-alerts"
import { getSession } from "@/lib/session"
import { INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE } from "@/lib/studio-features/areas/timetable"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { getDatePartsInTimeZone, getZonedWeekRangeUtc, isDateOnly, resolveStudioTimeZone } from "@/lib/timezone"
import type { BookingStatus } from "@prisma/client"

const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

export async function GET(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const searchParams = request.nextUrl.searchParams
  const weekOffset = parseInt(searchParams.get("weekOffset") || "0")
  const selectedDateParam = searchParams.get("date")
  const startDate = searchParams.get("start")
  const endDate = searchParams.get("end")

  try {
    const teacherId = session.user.teacherId
    const teacher = await db.teacher.findUnique({
      where: { id: teacherId },
      select: {
        studioId: true,
        studio: {
          select: {
            timezone: true,
            country: true,
          },
        },
      },
    })
    if (!teacher) {
      return NextResponse.json({ error: "Teacher not found" }, { status: 404 })
    }
    const studioTimeZone = resolveStudioTimeZone({
      studioTimeZone: teacher?.studio.timezone,
      country: teacher?.studio.country,
    })

    const customRange =
      startDate && endDate && isDateOnly(startDate) && isDateOnly(endDate)
        ? {
            start: new Date(`${startDate}T00:00:00.000Z`),
            end: new Date(`${endDate}T23:59:59.999Z`),
          }
        : null
    const hasSelectedDate = selectedDateParam && isDateOnly(selectedDateParam)
    const anchorDate = hasSelectedDate
      ? selectedDateParam
      : getDatePartsInTimeZone(new Date(), studioTimeZone).date
    const weekRange = customRange || getZonedWeekRangeUtc({
      date: anchorDate,
      timeZone: studioTimeZone,
      weekOffset: hasSelectedDate ? 0 : weekOffset,
      weekStartsOn: 1,
    })

    // Settings: "Instructors can see the whole studio's schedule". Off = their own classes only.
    const canSeeWholeStudio = await isStudioFeatureOn(teacher.studioId, INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE)

    const classes = await db.classSession.findMany({
      where: {
        studioId: teacher.studioId,
        ...(canSeeWholeStudio ? {} : { teacherId }),
        startTime: {
          gte: weekRange.start,
          lte: weekRange.end
        }
      },
      include: {
        classType: true,
        location: true,
        teacher: {
          select: {
            id: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
        bookings: {
          where: {
            status: { in: OCCUPIED_BOOKING_STATUSES },
          },
          select: {
            id: true,
            status: true,
            client: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                healthIssues: true,
                classNotes: true
              }
            }
          }
        },
        _count: {
          select: {
            bookings: {
              where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
            },
          },
        }
      },
      orderBy: { startTime: "asc" }
    })

    const classesWithAlerts = classes.map((classSession) => ({
      ...classSession,
      canManageClass: classSession.teacherId === teacherId,
      ...buildScheduleClientAlertCounts(classSession.bookings),
    }))

    return NextResponse.json(classesWithAlerts)
  } catch (error) {
    console.error("Failed to fetch teacher schedule:", error)
    return NextResponse.json({ error: "Failed to fetch schedule" }, { status: 500 })
  }
}














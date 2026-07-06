import { NextResponse } from "next/server"
import { TimeOffRequestStatus } from "@prisma/client"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { getZonedDateFilterRangeUtc, resolveStudioTimeZone } from "@/lib/timezone"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

function toDateOnly(value: Date) {
  return value.toISOString().slice(0, 10)
}

function getTimeOffClassRange(startDate: Date, endDate: Date, timeZone: string) {
  const range = getZonedDateFilterRangeUtc({
    startDate: toDateOnly(startDate),
    endDate: toDateOnly(endDate),
    timeZone,
  })

  if (!range.gte || !range.lte) {
    throw new Error("Invalid time-off date range")
  }

  return { start: range.gte, end: range.lte }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const modules = await getStudioModuleAccess(auth.studioId)
  if (!modules.timeOffEnabled) {
    return NextResponse.json({ error: "Time Off module is disabled for this studio" }, { status: 403 })
  }

  try {
    const { id } = await params

    const requestRow = await db.timeOffRequest.findFirst({
      where: {
        id,
        studioId: auth.studioId,
      },
      select: {
        id: true,
        teacherId: true,
        startDate: true,
        endDate: true,
        status: true,
        type: true,
        isHalfDayStart: true,
        isHalfDayEnd: true,
        teacher: {
          select: {
            id: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    })

    if (!requestRow) {
      return NextResponse.json({ error: "Time-off request not found" }, { status: 404 })
    }

    if (
      requestRow.status !== TimeOffRequestStatus.PENDING &&
      requestRow.status !== TimeOffRequestStatus.APPROVED
    ) {
      return NextResponse.json({ error: "Only pending or approved requests can be reassigned" }, { status: 409 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studioId },
      select: { timezone: true, country: true },
    })
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const { start, end } = getTimeOffClassRange(
      requestRow.startDate,
      requestRow.endDate,
      resolveStudioTimeZone({
        studioTimeZone: studio.timezone,
        country: studio.country,
      })
    )

    const [classes, teachers] = await Promise.all([
      db.classSession.findMany({
        where: {
          studioId: auth.studioId,
          teacherId: requestRow.teacherId,
          startTime: { gte: start, lte: end },
        },
        select: {
          id: true,
          startTime: true,
          endTime: true,
          classType: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
          _count: {
            select: {
              bookings: {
                where: { status: { in: ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] } },
              },
            },
          },
          teacher: {
            select: {
              id: true,
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
        orderBy: { startTime: "asc" },
      }),
      db.teacher.findMany({
        where: {
          studioId: auth.studioId,
          isActive: true,
          id: { not: requestRow.teacherId },
        },
        select: {
          id: true,
          user: {
            select: {
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
        orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
      }),
    ])

    return NextResponse.json({
      request: {
        ...requestRow,
        teacherName: `${requestRow.teacher.user.firstName} ${requestRow.teacher.user.lastName}`,
      },
      classes: classes.map((item) => ({
        id: item.id,
        startTime: item.startTime,
        endTime: item.endTime,
        classTypeId: item.classType.id,
        classTypeName: item.classType.name,
        locationId: item.location.id,
        locationName: item.location.name,
        bookingCount: item._count.bookings,
        currentTeacherId: item.teacher.id,
        currentTeacherName: `${item.teacher.user.firstName} ${item.teacher.user.lastName}`,
      })),
      teachers: teachers.map((item) => ({
        id: item.id,
        name: `${item.user.firstName} ${item.user.lastName}`,
        email: item.user.email,
      })),
    })
  } catch (error) {
    console.error("Failed to load affected classes for time-off request:", error)
    return NextResponse.json({ error: "Failed to load affected classes" }, { status: 500 })
  }
}

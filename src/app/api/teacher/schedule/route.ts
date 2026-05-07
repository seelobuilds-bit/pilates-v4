import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildScheduleClientAlertCounts } from "@/lib/schedule-alerts"
import { getSession } from "@/lib/session"

export async function GET(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const searchParams = request.nextUrl.searchParams
  const weekOffset = parseInt(searchParams.get("weekOffset") || "0")
  const selectedDateParam = searchParams.get("date")

  try {
    const teacherId = session.user.teacherId

    const anchorDate = selectedDateParam
      ? new Date(`${selectedDateParam}T12:00:00`)
      : new Date()
    const safeAnchorDate = Number.isNaN(anchorDate.getTime()) ? new Date() : anchorDate

    // Calculate week start and end
    const currentDay = safeAnchorDate.getDay()
    const startOfWeek = new Date(safeAnchorDate)
    startOfWeek.setDate(safeAnchorDate.getDate() - currentDay + (selectedDateParam ? 0 : weekOffset * 7))
    startOfWeek.setHours(0, 0, 0, 0)
    
    const endOfWeek = new Date(startOfWeek)
    endOfWeek.setDate(startOfWeek.getDate() + 6)
    endOfWeek.setHours(23, 59, 59, 999)

    const classes = await db.classSession.findMany({
      where: {
        teacherId,
        startTime: {
          gte: startOfWeek,
          lte: endOfWeek
        }
      },
      include: {
        classType: true,
        location: true,
        bookings: {
          where: {
            status: "CONFIRMED"
          },
          select: {
            client: {
              select: {
                healthIssues: true,
                classNotes: true
              }
            }
          }
        },
        _count: { select: { bookings: true } }
      },
      orderBy: { startTime: "asc" }
    })

    const classesWithAlerts = classes.map((classSession) => ({
      ...classSession,
      ...buildScheduleClientAlertCounts(classSession.bookings),
    }))

    return NextResponse.json(classesWithAlerts)
  } catch (error) {
    console.error("Failed to fetch teacher schedule:", error)
    return NextResponse.json({ error: "Failed to fetch schedule" }, { status: 500 })
  }
}





















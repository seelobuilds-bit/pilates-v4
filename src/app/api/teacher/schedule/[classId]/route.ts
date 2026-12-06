import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildScheduleClientAlertCounts } from "@/lib/schedule-alerts"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import { resolveStripeCurrencyFromStudio } from "@/lib/studio-stripe-accounts"
import { teacherVisibleClientPhone } from "@/lib/teacher-client-contact"
import { instructorBookingChangesAllowed } from "@/lib/staff-booking-move"
import { INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE } from "@/lib/studio-features/areas/timetable"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

export const dynamic = "force-dynamic"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { classId } = await params
    const teacherId = session.user.teacherId
    const currentTeacher = await db.teacher.findUnique({
      where: { id: teacherId },
      select: { studioId: true },
    })
    if (!currentTeacher) {
      return NextResponse.json({ error: "Teacher not found" }, { status: 404 })
    }

    // Teachers can inspect every class in their studio unless the studio turned off
    // "Instructors can see the whole studio's schedule"; write endpoints always enforce ownership.
    const canSeeWholeStudio = await isStudioFeatureOn(currentTeacher.studioId, INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE)
    const classSession = await db.classSession.findFirst({
      where: {
        id: classId,
        studioId: currentTeacher.studioId,
        ...(canSeeWholeStudio ? {} : { teacherId }),
      },
      include: {
        classType: {
          select: {
            id: true,
            name: true,
            price: true,
          }
        },
        location: {
          select: {
            id: true,
            name: true,
            timezone: true,
          }
        },
        teacher: {
          select: {
            id: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
        bookings: {
          where: {
            status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW"] }
          },
          include: {
            client: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phone: true,
                healthIssues: true,
                classNotes: true
              }
            }
          }
        },
        _count: {
          select: {
            bookings: {
              where: { status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW"] } }
            }
          }
        }
      }
    })

    if (!classSession) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    const canManageClass = classSession.teacherId === teacherId
    const clientIds = Array.from(new Set(classSession.bookings.map((booking) => booking.client.id)))

    const [studio, availableTeachers, latestSwapRequest, moduleAccess, priorAttendanceCounts, bookingChangesEnabled] = await Promise.all([
      db.studio.findUnique({
        where: { id: classSession.studioId },
        select: {
          id: true,
          requiresClassSwapApproval: true,
          stripeAccountId: true,
          stripeChargesEnabled: true,
          stripePayoutsEnabled: true,
          stripeOnboardingComplete: true,
          stripeCurrency: true,
          multiStripeAccountsAllowed: true,
          multiStripeAccountsEnabled: true,
          stripeAccounts: {
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
            select: {
              id: true,
              label: true,
              stripeAccountId: true,
              currency: true,
              locationId: true,
              isDefault: true,
              chargesEnabled: true,
              payoutsEnabled: true,
              onboardingComplete: true,
              disabledAt: true,
              status: true,
            },
          },
        },
      }),
      canManageClass ? db.teacher.findMany({
        where: {
          studioId: classSession.studioId,
          isActive: true,
          id: { not: teacherId },
        },
        select: {
          id: true,
          user: {
            select: { firstName: true, lastName: true },
          },
        },
        orderBy: { createdAt: "asc" },
      }) : Promise.resolve([]),
      canManageClass ? db.classSwapRequest.findFirst({
        where: {
          classSessionId: classSession.id,
          fromTeacherId: teacherId,
        },
        include: {
          toTeacher: {
            select: {
              id: true,
              user: { select: { firstName: true, lastName: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }) : Promise.resolve(null),
      getStudioModuleAccess(classSession.studioId),
      clientIds.length > 0
        ? db.booking.groupBy({
            by: ["clientId"],
            where: {
              studioId: classSession.studioId,
              clientId: { in: clientIds },
              status: "COMPLETED",
              classSession: { startTime: { lt: classSession.startTime } },
            },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      canManageClass ? instructorBookingChangesAllowed(classSession.studioId) : Promise.resolve(false),
    ])

    const priorAttendanceByClientId = new Map(
      priorAttendanceCounts.map((entry) => [entry.clientId, entry._count._all])
    )

    const alertCounts = buildScheduleClientAlertCounts(classSession.bookings)
    const resolvedPaymentCurrency = studio
      ? resolveStripeCurrencyFromStudio(studio, {
          locationId: classSession.location.id,
          currency: studio.stripeCurrency,
        })
      : null
    const paymentCurrency = normalizeCurrencyCode(resolvedPaymentCurrency || studio?.stripeCurrency || "usd")

    return NextResponse.json(
      {
        ...classSession,
        canManageClass,
        paymentCurrency,
        bookings: classSession.bookings.map((booking) => ({
          ...booking,
          priorClassesAttended: priorAttendanceByClientId.get(booking.client.id) || 0,
          client: {
            ...booking.client,
            email: moduleAccess.teacherInboxEnabled ? booking.client.email : null,
            // Everyone booked into the instructor's own class has booked with them.
            phone: teacherVisibleClientPhone(booking.client.phone, {
              teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
              bookedWithTeacher: canManageClass,
            }),
          },
        })),
        ...alertCounts,
        availableSwapTeachers: availableTeachers,
        swapPolicy: {
          requiresApproval: studio?.requiresClassSwapApproval !== false,
        },
        latestSwapRequest,
        teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
        // Features & rules > Timetable > "Instructors can cancel and move clients".
        canChangeBookings: bookingChangesEnabled,
      },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } }
    )
  } catch (error) {
    console.error("Failed to fetch class:", error)
    return NextResponse.json({ error: "Failed to fetch class" }, { status: 500 })
  }
}

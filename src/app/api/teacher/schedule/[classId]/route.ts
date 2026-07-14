import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildScheduleClientAlertCounts } from "@/lib/schedule-alerts"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { resolveStaffClassPaymentRoute } from "@/lib/staff-class-payment-routing"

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

    // Fetch class session - only if it belongs to this teacher
    const classSession = await db.classSession.findFirst({
      where: {
        id: classId,
        teacherId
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

    const [studio, availableTeachers, latestSwapRequest, moduleAccess] = await Promise.all([
      db.studio.findUnique({
        where: { id: classSession.studioId },
        select: {
          id: true,
          subdomain: true,
          paymentProvider: true,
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
      db.teacher.findMany({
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
      }),
      db.classSwapRequest.findFirst({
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
      }),
      getStudioModuleAccess(classSession.studioId),
    ])

    const alertCounts = buildScheduleClientAlertCounts(classSession.bookings)
    let paymentCurrency: string | null = null
    let paymentRouteError: string | null = null
    if (studio) {
      try {
        paymentCurrency = (
          await resolveStaffClassPaymentRoute(studio, {
            locationId: classSession.location.id,
          })
        ).currency
      } catch (error) {
        paymentRouteError =
          error instanceof Error ? error.message : "The class payment account is not ready"
      }
    }

    return NextResponse.json({
      ...classSession,
      paymentCurrency,
      paymentRouteError,
      bookings: classSession.bookings.map((booking) => ({
        ...booking,
        client: {
          ...booking.client,
          email: moduleAccess.teacherInboxEnabled ? booking.client.email : null,
          phone: moduleAccess.teacherInboxEnabled ? booking.client.phone : null,
        },
      })),
      ...alertCounts,
      availableSwapTeachers: availableTeachers,
      swapPolicy: {
        requiresApproval: studio?.requiresClassSwapApproval !== false,
      },
      latestSwapRequest,
      teacherInboxEnabled: moduleAccess.teacherInboxEnabled,
    })
  } catch (error) {
    console.error("Failed to fetch class:", error)
    return NextResponse.json({ error: "Failed to fetch class" }, { status: 500 })
  }
}


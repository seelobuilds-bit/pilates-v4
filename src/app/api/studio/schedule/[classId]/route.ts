import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { buildScheduleClientAlertCounts } from "@/lib/schedule-alerts"
import { cancelClassSessionsForStudio } from "@/lib/class-session-cancellation"
import { resolveLocationTimeZone } from "@/lib/timezone"
import { resolveStaffClassPaymentRoute } from "@/lib/staff-class-payment-routing"
import type { BookingStatus } from "@prisma/client"

const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId

  const classSession = await db.classSession.findFirst({
    where: {
      id: classId,
      studioId
    },
    include: {
      classType: true,
      teacher: {
        include: {
          user: {
            select: { firstName: true, lastName: true }
          }
        }
      },
      location: true,
      bookings: {
        where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
        include: {
          client: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              healthIssues: true,
              classNotes: true,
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
    }
  })

  if (!classSession) {
    return NextResponse.json({ error: "Class not found" }, { status: 404 })
  }

  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      subdomain: true,
      paymentProvider: true,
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
  })
  let paymentCurrency: string | null = null
  let paymentRouteError: string | null = null
  if (studio) {
    try {
      paymentCurrency = (
        await resolveStaffClassPaymentRoute(studio, {
          locationId: classSession.locationId,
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
    ...buildScheduleClientAlertCounts(classSession.bookings),
  })
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId

  try {
    const body = await request.json()
    const { startTime, endTime, capacity, teacherId, locationId, timeZone } = body

    // Verify the class belongs to this studio
    const existingClass = await db.classSession.findFirst({
      where: {
        id: classId,
        studioId
      },
      include: {
        location: {
          select: { timezone: true },
        },
        _count: {
          select: {
            bookings: {
              where: { status: { in: OCCUPIED_BOOKING_STATUSES } },
            },
          },
        }
      }
    })

    if (!existingClass) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    // Ensure capacity isn't reduced below current bookings
    if (capacity < existingClass._count.bookings) {
      return NextResponse.json({ 
        error: `Cannot reduce capacity below current bookings (${existingClass._count.bookings})` 
      }, { status: 400 })
    }

    const nextLocation = locationId
      ? await db.location.findFirst({
          where: { id: locationId, studioId },
          select: { timezone: true },
        })
      : null
    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: { timezone: true, country: true },
    })

    const nextTimeZone = resolveLocationTimeZone({
      locationTimeZone: nextLocation?.timezone ?? existingClass.location?.timezone,
      studioTimeZone: typeof timeZone === "string" ? timeZone : studio?.timezone,
      country: studio?.country,
    })

    const updated = await db.classSession.update({
      where: { id: classId },
      data: {
        startTime: startTime ? new Date(startTime) : undefined,
        endTime: endTime ? new Date(endTime) : undefined,
        capacity,
        teacherId,
        locationId,
        timezone: nextTimeZone,
      },
      include: {
        classType: true,
        teacher: {
          include: {
            user: {
              select: { firstName: true, lastName: true }
            }
          }
        },
        location: true
      }
    })

    return NextResponse.json(updated)
  } catch (error) {
    console.error("Failed to update class session:", error)
    return NextResponse.json({ error: "Failed to update class session" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ classId: string }> }
) {
  const session = await getSession()
  const { classId } = await params

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId

  try {
    const existingClass = await db.classSession.findFirst({
      where: {
        id: classId,
        studioId
      },
      select: { id: true },
    })

    if (!existingClass) {
      return NextResponse.json({ error: "Class not found" }, { status: 404 })
    }

    const result = await cancelClassSessionsForStudio(db, {
      studioId,
      classSessionIds: [classId],
      actorUserId: session.user.id,
    })

    return NextResponse.json({ 
      success: true,
      ...result,
    })
  } catch (error) {
    console.error("Failed to delete class session:", error)
    return NextResponse.json({ error: "Failed to delete class session" }, { status: 500 })
  }
}

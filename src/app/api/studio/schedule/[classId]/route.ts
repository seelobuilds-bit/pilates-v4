import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { buildScheduleClientAlertCounts } from "@/lib/schedule-alerts"
import { cancelClassSessionsForStudio } from "@/lib/class-session-cancellation"
import { resolveLocationTimeZone } from "@/lib/timezone"
import { resolveStripeCurrencyFromStudio } from "@/lib/studio-stripe-accounts"
import { resolveBookingCancellationRefund } from "@/lib/booking-cancellation-summary"
import { lockClassSession } from "@/lib/db-locks"
import type { BookingStatus } from "@prisma/client"
import { buildClassBookingLinkPath, signClassBookingLink } from "@/lib/class-booking-link"
import { classEventSettingsFromConfig } from "@/lib/class-event-settings"

const OCCUPIED_BOOKING_STATUSES: BookingStatus[] = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"]

export const dynamic = "force-dynamic"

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
      waitlists: {
        where: { status: { in: ["WAITING", "NOTIFIED"] } },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          position: true,
          status: true,
          notifiedAt: true,
          createdAt: true,
          client: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
            },
          },
        },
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

  const clientIds = Array.from(new Set(classSession.bookings.map((booking) => booking.client.id)))
  const [studio, priorAttendanceCounts, cancelledBookings] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        id: true,
        subdomain: true,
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
    clientIds.length > 0
      ? db.booking.groupBy({
          by: ["clientId"],
          where: {
            studioId,
            clientId: { in: clientIds },
            status: "COMPLETED",
            classSession: { startTime: { lt: classSession.startTime } },
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    db.booking.findMany({
      where: {
        studioId,
        classSessionId: classSession.id,
        status: "CANCELLED",
      },
      orderBy: [{ cancelledAt: "desc" }, { updatedAt: "desc" }],
      include: {
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        payment: {
          select: {
            status: true,
            refundedAmount: true,
            refundedAt: true,
            currency: true,
            refunds: {
              select: {
                amountMinor: true,
                status: true,
                completedAt: true,
              },
            },
          },
        },
        creditLedger: {
          select: {
            delta: true,
            reason: true,
            createdAt: true,
          },
        },
      },
    }),
  ])
  const priorAttendanceByClientId = new Map(
    priorAttendanceCounts.map((entry) => [entry.clientId, entry._count._all])
  )
  const paymentCurrency = studio
    ? resolveStripeCurrencyFromStudio(studio, {
        locationId: classSession.locationId,
        currency: studio.stripeCurrency,
      })
    : null

  return NextResponse.json(
    {
      ...classSession,
      bookings: classSession.bookings.map((booking) => ({
        ...booking,
        priorClassesAttended: priorAttendanceByClientId.get(booking.client.id) || 0,
      })),
      cancelledBookings: cancelledBookings.map((booking) => ({
        id: booking.id,
        cancelledAt: booking.cancelledAt || booking.updatedAt,
        cancellationReason: booking.cancellationReason,
        attendeeName: booking.attendeeName,
        client: booking.client,
        refund: resolveBookingCancellationRefund(booking),
      })),
      paymentCurrency: paymentCurrency || studio?.stripeCurrency || null,
      ...buildScheduleClientAlertCounts(classSession.bookings),
      // "Copy booking link": opens this class for anyone, even beyond the normal booking window.
      // Events get a "Copy website code" button for the studio's events page.
      isEvent: classEventSettingsFromConfig(classSession.classType.bookingFlowConfig).isEvent,
      bookingLinkPath: studio?.subdomain
        ? buildClassBookingLinkPath({
            subdomain: studio.subdomain,
            classSessionId: classSession.id,
            code: signClassBookingLink({ studioId, classSessionId: classSession.id }),
          })
        : null,
    },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  )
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

    // A teacher or location from another studio is refused, as when a class is created (security S4).
    if (teacherId !== undefined && teacherId !== null) {
      const teacher =
        typeof teacherId === "string" && teacherId
          ? await db.teacher.findFirst({ where: { id: teacherId, studioId }, select: { id: true } })
          : null
      if (!teacher) {
        return NextResponse.json({ error: "Teacher not found" }, { status: 400 })
      }
    }
    if (locationId !== undefined && locationId !== null && (typeof locationId !== "string" || !locationId)) {
      return NextResponse.json({ error: "Location not found" }, { status: 400 })
    }
    const nextLocation = locationId
      ? await db.location.findFirst({
          where: { id: locationId, studioId },
          select: { timezone: true },
        })
      : null
    if (locationId && !nextLocation) {
      return NextResponse.json({ error: "Location not found" }, { status: 400 })
    }
    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: { timezone: true, country: true },
    })

    const nextTimeZone = resolveLocationTimeZone({
      locationTimeZone: nextLocation?.timezone ?? existingClass.location?.timezone,
      studioTimeZone: typeof timeZone === "string" ? timeZone : studio?.timezone,
      country: studio?.country,
    })

    // Count again while holding the class, the same lock every booking takes, so a
    // booking made while this page was open cannot end up over the new size.
    const outcome = await db.$transaction(async (tx) => {
      await lockClassSession(tx, classId)
      if (typeof capacity === "number") {
        const placesTaken = await tx.booking.count({
          where: { classSessionId: classId, status: { in: OCCUPIED_BOOKING_STATUSES } },
        })
        if (capacity < placesTaken) return { kind: "BELOW_BOOKINGS" as const, placesTaken }
      }
      const updated = await tx.classSession.update({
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
      return { kind: "UPDATED" as const, updated }
    })

    if (outcome.kind === "BELOW_BOOKINGS") {
      return NextResponse.json({
        error: `Cannot reduce capacity below current bookings (${outcome.placesTaken})`
      }, { status: 400 })
    }

    return NextResponse.json(outcome.updated)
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

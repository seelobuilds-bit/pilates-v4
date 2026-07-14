import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveOwnerEntityReportContext } from "@/lib/reporting/entity-route-context"
import { buildClassTypeEntityResponse } from "@/lib/reporting/entity-response"
import { loadClassTypeEntityReport } from "@/lib/reporting/entity-loaders"
import { getSession } from "@/lib/session"
import { sanitizeClassBookingFlowOverrideInput } from "@/lib/booking-flow-config"
import { resolveProviderDefaultCurrency } from "@/lib/provider-default-currency"

const ACTIVE_BOOKING_STATUSES = ["PENDING", "CONFIRMED", "COMPLETED", "NO_SHOW"] as const

function toJsonField(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null || value === undefined
    ? Prisma.JsonNull
    : (value as Prisma.InputJsonValue)
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ classTypeId: string }> }
) {
  const context = await resolveOwnerEntityReportContext(request)
  if (!context.ok) return context.response

  const { classTypeId } = await params
  const now = new Date()
  const [classTypeReport, studio, lifecycleCounts] = await Promise.all([
    loadClassTypeEntityReport({
      studioId: context.studioId,
      classTypeId,
      startDate: context.startDate,
      endDate: context.endDate,
    }),
    db.studio.findUnique({
      where: { id: context.studioId },
      select: {
        paymentProvider: true,
        stripeCurrency: true,
        country: true,
        paymentAccounts: {
          where: { provider: "RYFT", disabledAt: null },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            currency: true,
            locationId: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
          },
        },
      },
    }),
    Promise.all([
      db.classSession.count({
        where: { studioId: context.studioId, classTypeId },
      }),
      db.classSession.count({
        where: { studioId: context.studioId, classTypeId, startTime: { gte: now } },
      }),
      db.booking.count({
        where: {
          studioId: context.studioId,
          status: { in: [...ACTIVE_BOOKING_STATUSES] },
          classSession: { classTypeId },
        },
      }),
    ]),
  ])

  if (!classTypeReport) {
    return NextResponse.json({ error: "Class type not found" }, { status: 404 })
  }

  return NextResponse.json(
    {
      ...buildClassTypeEntityResponse({
      classType: classTypeReport.classType,
      stats: classTypeReport.stats,
      locationIds: classTypeReport.locationIds,
      teacherIds: classTypeReport.teacherIds,
      }),
      lifecycleCounts: {
        totalSessions: lifecycleCounts[0],
        upcomingSessions: lifecycleCounts[1],
        activeBookings: lifecycleCounts[2],
      },
      currency: studio ? resolveProviderDefaultCurrency(studio) : "usd",
    }
  )
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ classTypeId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { classTypeId } = await params
    const classType = await db.classType.findFirst({
      where: {
        id: classTypeId,
        studioId: session.user.studioId,
      },
      select: {
        id: true,
        isActive: true,
      },
    })

    if (!classType) {
      return NextResponse.json({ error: "Class type not found" }, { status: 404 })
    }

    const now = new Date()
    const [totalSessions, upcomingSessions, activeBookings] = await Promise.all([
      db.classSession.count({
        where: { studioId: session.user.studioId, classTypeId },
      }),
      db.classSession.count({
        where: { studioId: session.user.studioId, classTypeId, startTime: { gte: now } },
      }),
      db.booking.count({
        where: {
          studioId: session.user.studioId,
          status: { in: [...ACTIVE_BOOKING_STATUSES] },
          classSession: { classTypeId },
        },
      }),
    ])

    const lifecycleCounts = {
      totalSessions,
      upcomingSessions,
      activeBookings,
    }

    if (totalSessions === 0) {
      await db.classType.delete({
        where: { id: classTypeId },
      })

      return NextResponse.json({
        success: true,
        action: "deleted",
        lifecycleCounts,
        message: "Class type deleted.",
      })
    }

    await db.classType.update({
      where: { id: classTypeId },
      data: { isActive: false },
    })

    return NextResponse.json({
      success: true,
      action: classType.isActive ? "archived" : "already_archived",
      lifecycleCounts,
      message:
        upcomingSessions > 0
          ? "Class type archived. Existing scheduled sessions remain bookable."
          : "Class type archived because it has historical usage.",
    })
  } catch (error) {
    console.error("Failed to delete class type:", error)
    return NextResponse.json({ error: "Failed to delete class type" }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ classTypeId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { classTypeId } = await params
    const body = await request.json()
    const { name, description, duration, capacity, price, isActive, bookingFlowConfig } = body

    const classType = await db.classType.updateMany({
      where: {
        id: classTypeId,
        studioId: session.user.studioId
      },
      data: {
        name,
        description,
        duration,
        capacity,
        price,
        isActive,
        bookingFlowConfig: toJsonField(sanitizeClassBookingFlowOverrideInput(bookingFlowConfig)),
      }
    })

    if (classType.count === 0) {
      return NextResponse.json({ error: "Class type not found" }, { status: 404 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Failed to update class type:", error)
    return NextResponse.json({ error: "Failed to update class type" }, { status: 500 })
  }
}

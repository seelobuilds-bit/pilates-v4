import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveOwnerEntityReportContext } from "@/lib/reporting/entity-route-context"
import { buildClassTypeEntityResponse } from "@/lib/reporting/entity-response"
import { loadClassTypeEntityReport } from "@/lib/reporting/entity-loaders"
import { getSession } from "@/lib/session"
import { sanitizeClassBookingFlowOverrideInput } from "@/lib/booking-flow-config"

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
  const [classTypeReport, studio] = await Promise.all([
    loadClassTypeEntityReport({
      studioId: context.studioId,
      classTypeId,
      startDate: context.startDate,
      endDate: context.endDate,
    }),
    db.studio.findUnique({
      where: { id: context.studioId },
      select: { stripeCurrency: true },
    }),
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
      currency: (studio?.stripeCurrency || "usd").toLowerCase(),
    }
  )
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

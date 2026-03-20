import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveOwnerEntityReportContext } from "@/lib/reporting/entity-route-context"
import { buildLocationEntityResponse } from "@/lib/reporting/entity-response"
import { loadLocationEntityReport } from "@/lib/reporting/entity-loaders"
import { getSession } from "@/lib/session"
import { normalizeTimeZone } from "@/lib/timezone"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ locationId: string }> }
) {
  const context = await resolveOwnerEntityReportContext(request)
  if (!context.ok) return context.response

  const { locationId } = await params
  const locationReport = await loadLocationEntityReport({
    studioId: context.studioId,
    locationId,
    startDate: context.startDate,
    endDate: context.endDate,
  })

  if (!locationReport) {
    return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

  return NextResponse.json(
    buildLocationEntityResponse({
      location: locationReport.location,
      stats: locationReport.stats,
    })
  )
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ locationId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { locationId } = await params
    const body = await request.json()
    const { name, address, city, state, zipCode, phone, timezone, isActive } = body
    const normalizedTimeZone =
      timezone === undefined ? undefined : normalizeTimeZone(typeof timezone === "string" ? timezone : null)

    if (timezone !== undefined && !normalizedTimeZone) {
      return NextResponse.json({ error: "Invalid timezone" }, { status: 400 })
    }

    const location = await db.location.updateMany({
      where: {
        id: locationId,
        studioId: session.user.studioId
      },
      data: {
        name,
        address,
        city,
        state,
        zipCode,
        phone,
        timezone: normalizedTimeZone,
        isActive
      }
    })

    if (location.count === 0) {
      return NextResponse.json({ error: "Location not found" }, { status: 404 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Failed to update location:", error)
    return NextResponse.json({ error: "Failed to update location" }, { status: 500 })
  }
}

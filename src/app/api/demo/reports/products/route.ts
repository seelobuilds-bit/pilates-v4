import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getDemoStudioId } from "@/lib/demo-studio"
import { loadStudioProductReport } from "@/lib/reporting/products-loader"

export async function GET(request: NextRequest) {
  const studioId = await getDemoStudioId()
  if (!studioId) {
    return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
  }

  const requestedLocationId = request.nextUrl.searchParams.get("locationId")?.trim() || null
  const location = requestedLocationId
    ? await db.location.findFirst({
        where: { id: requestedLocationId, studioId },
        select: { id: true },
      })
    : null
  if (requestedLocationId && !location) {
    return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

  return NextResponse.json(
    await loadStudioProductReport({
      studioId,
      locationId: location?.id || null,
      searchParams: request.nextUrl.searchParams,
    })
  )
}

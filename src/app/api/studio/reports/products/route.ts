import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { loadStudioProductReport } from "@/lib/reporting/products-loader"

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const studioId = session.user.studioId
  const locationId = request.nextUrl.searchParams.get("locationId")?.trim() || null
  if (locationId) {
    const location = await db.location.findFirst({ where: { id: locationId, studioId }, select: { id: true } })
    if (!location) return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

  return NextResponse.json(
    await loadStudioProductReport({ studioId, locationId, searchParams: request.nextUrl.searchParams })
  )
}

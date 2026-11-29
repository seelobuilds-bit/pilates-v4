import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { loadProfitPerClassReport } from "@/lib/reporting/profit-per-class-loader"

// Reports > Utilisation > Profit per class. Studio owners only; read-only.
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const studioId = session.user.studioId
  const disabled = await requireStudioFeatureGate(studioId, "reportsEnabled", "Reports")
  if (disabled) return disabled

  const searchParams = request.nextUrl.searchParams
  const rawLocationId = searchParams.get("locationId")?.trim()
  const locationId = rawLocationId && rawLocationId !== "all" ? rawLocationId : null
  if (locationId) {
    const location = await db.location.findFirst({ where: { id: locationId, studioId }, select: { id: true } })
    if (!location) return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

  try {
    const report = await loadProfitPerClassReport({ studioId, locationId, searchParams, fresh: searchParams.get("fresh") === "1" })
    return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("Profit per class report failed:", error)
    return NextResponse.json({ error: "Profit per class could not be loaded" }, { status: 500 })
  }
}

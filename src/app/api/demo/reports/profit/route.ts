import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getDemoStudioId } from "@/lib/demo-studio"
import { loadProfitPerClassReport } from "@/lib/reporting/profit-per-class-loader"

// The demo studio's copy of Reports > Utilisation > Profit per class (read-only).
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const studioId = await getDemoStudioId()
  if (!studioId) return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })

  const searchParams = request.nextUrl.searchParams
  const rawLocationId = searchParams.get("locationId")?.trim()
  const locationId = rawLocationId && rawLocationId !== "all" ? rawLocationId : null
  if (locationId) {
    const location = await db.location.findFirst({ where: { id: locationId, studioId }, select: { id: true } })
    if (!location) return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

  try {
    return NextResponse.json(await loadProfitPerClassReport({ studioId, locationId, searchParams }))
  } catch (error) {
    console.error("Demo profit per class report failed:", error)
    return NextResponse.json({ error: "Profit per class could not be loaded" }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getDemoStudioId } from "@/lib/demo-studio"
import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
import { resolveStudioReportTimeZone } from "@/lib/reporting/studio-report-timezone"
import { loadPromotionCodeReport } from "@/lib/reporting/promotion-codes-query"

// Demo copy of /api/studio/reports/promotions for the read-only demo Reports page.
export async function GET(request: NextRequest) {
  const studioId = await getDemoStudioId()
  if (!studioId) {
    return NextResponse.json({ error: "Demo studio not configured" }, { status: 404 })
  }

  const searchParams = request.nextUrl.searchParams
  const args = buildStudioReportRequestArgs(studioId, searchParams, {
    timeZone: await resolveStudioReportTimeZone(studioId, searchParams),
  })
  if (args.locationId) {
    const location = await db.location.findFirst({ where: { id: args.locationId, studioId }, select: { id: true } })
    if (!location) return NextResponse.json({ error: "Location not found" }, { status: 404 })
  }

  const report = await loadPromotionCodeReport({
    studioId,
    startDate: args.startDate,
    endDate: args.reportEndDate,
    locationId: args.locationId,
  })
  return NextResponse.json(
    { ...report, startDate: args.startDate.toISOString(), endDate: args.reportEndDate.toISOString(), generatedAt: new Date().toISOString() },
    { headers: { "Cache-Control": "private, no-store" } }
  )
}

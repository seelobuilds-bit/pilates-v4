import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
import { resolveStudioReportTimeZone } from "@/lib/reporting/studio-report-timezone"
import { loadPromotionCodeReport } from "@/lib/reporting/promotion-codes-query"

// Promo codes tab in Reports: each code and special offer with uses, bookings, money and discount.
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId
  const disabled = await requireStudioFeatureGate(studioId, "reportsEnabled", "Reports")
  if (disabled) return disabled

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

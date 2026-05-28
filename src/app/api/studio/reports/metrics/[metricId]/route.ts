import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
import { loadStudioReportData } from "@/lib/reporting/studio-report-loader"
import {
  buildStudioReportMetricDrilldown,
  isStudioReportMetricDrilldownId,
} from "@/lib/reporting/report-metric-drilldown"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ metricId: string }> }
) {
  let session: Awaited<ReturnType<typeof getSession>>
  try {
    session = await getSession()
  } catch (error) {
    console.error("Failed to resolve session for report metric drilldown:", error)
    return NextResponse.json({ error: "Session unavailable" }, { status: 503 })
  }

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { metricId } = await params
  if (!isStudioReportMetricDrilldownId(metricId)) {
    return NextResponse.json({ error: "Unknown report metric" }, { status: 404 })
  }

  const studioId = session.user.studioId
  const disabledResponse = await requireStudioFeatureGate(studioId, "reportsEnabled", "Reports")
  if (disabledResponse) return disabledResponse

  const args = buildStudioReportRequestArgs(studioId, request.nextUrl.searchParams)

  try {
    const data = await loadStudioReportData(args)
    return NextResponse.json(
      buildStudioReportMetricDrilldown({
        metricId,
        data,
        startDate: args.startDate,
        reportEndDate: args.reportEndDate,
        locationId: args.locationId,
        refundMode: args.refundMode,
        displayCurrency: args.displayCurrency || args.currency,
      })
    )
  } catch (error) {
    console.error("Failed to load report metric drilldown:", error)
    return NextResponse.json({ error: "Failed to load report metric drilldown" }, { status: 500 })
  }
}

import { buildStudioReportFallbackResponse } from "@/lib/reporting/studio-report-fallback-response"
import { loadStudioReportData } from "@/lib/reporting/studio-report-loader"
import { runStudioReport } from "@/lib/reporting/studio-report-runner"
import type { RevenueRefundMode } from "./store-revenue"

export async function buildStudioReportResponse(args: {
  studioId: string
  days: number
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
  refundMode?: RevenueRefundMode
}) {
  const { studioId, days, startDate, reportEndDate, previousStartDate, locationId, currency, refundMode } = args

  try {
    const data = await loadStudioReportData({
      studioId,
      startDate,
      reportEndDate,
      previousStartDate,
      locationId,
      currency,
    })

    return runStudioReport({
      studioId,
      days,
      startDate,
      reportEndDate,
      locationId,
      currency,
      refundMode,
      data,
    })
  } catch (error) {
    console.error("Failed to load full reports payload:", error)
    return buildStudioReportFallbackResponse({
      studioId,
      days,
      startDate,
      reportEndDate,
      locationId,
    })
  }
}

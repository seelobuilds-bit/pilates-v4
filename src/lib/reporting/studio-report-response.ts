import { buildStudioReportFallbackResponse } from "@/lib/reporting/studio-report-fallback-response"
import { loadStudioReportData } from "@/lib/reporting/studio-report-loader"
import { runStudioReport } from "@/lib/reporting/studio-report-runner"

export async function buildStudioReportResponse(args: {
  studioId: string
  days: number
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
}) {
  const { studioId, days, startDate, reportEndDate, previousStartDate, locationId, currency } = args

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

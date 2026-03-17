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
}) {
  const { studioId, days, startDate, reportEndDate, previousStartDate, locationId } = args

  try {
    const data = await loadStudioReportData({
      studioId,
      startDate,
      reportEndDate,
      previousStartDate,
      locationId,
    })

    return runStudioReport({
      studioId,
      days,
      startDate,
      reportEndDate,
      locationId,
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

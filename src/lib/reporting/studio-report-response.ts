import { buildStudioReportFallbackResponse } from "@/lib/reporting/studio-report-fallback-response"
import { loadStudioReportData } from "@/lib/reporting/studio-report-loader"
import { runStudioReport } from "@/lib/reporting/studio-report-runner"
import {
  applyReportPerformanceHeaders,
  createReportPerformanceTimer,
  reportPerformanceLogPayload,
  timeReportStep,
} from "./report-performance"
import type { RevenueRefundMode } from "./store-revenue"

export async function buildStudioReportResponse(args: {
  studioId: string
  days: number
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
  displayCurrency?: string
  refundMode?: RevenueRefundMode
}) {
  const { studioId, days, startDate, reportEndDate, previousStartDate, locationId, currency, displayCurrency, refundMode } = args
  const timer = createReportPerformanceTimer()

  try {
    const data = await timeReportStep(timer, "load", () =>
      loadStudioReportData({
        studioId,
        startDate,
        reportEndDate,
        previousStartDate,
        locationId,
        currency,
      })
    )

    const response = await timeReportStep(timer, "build", () =>
      runStudioReport({
        studioId,
        days,
        startDate,
        reportEndDate,
        locationId,
        currency,
        displayCurrency,
        refundMode,
        data,
      })
    )
    applyReportPerformanceHeaders(response, timer)
    console.info("studio report performance", reportPerformanceLogPayload({ ...args, timer }))
    return response
  } catch (error) {
    console.error("Failed to load full reports payload:", error)
    const response = await timeReportStep(timer, "fallback", () =>
      buildStudioReportFallbackResponse({
        studioId,
        days,
        startDate,
        reportEndDate,
        locationId,
      })
    )
    applyReportPerformanceHeaders(response, timer)
    console.info("studio report performance", reportPerformanceLogPayload({ ...args, partial: true, timer }))
    return response
  }
}

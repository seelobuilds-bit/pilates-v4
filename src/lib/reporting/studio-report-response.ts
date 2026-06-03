import { buildStudioReportFallbackResponse } from "@/lib/reporting/studio-report-fallback-response"
import { buildFastStudioReportResponse } from "@/lib/reporting/studio-report-fast-response"
import { loadStudioReportData } from "@/lib/reporting/studio-report-loader"
import { runStudioReport } from "@/lib/reporting/studio-report-runner"
import {
  applyReportPerformanceHeaders,
  createReportPerformanceTimer,
  reportPerformanceLogPayload,
  timeReportStep,
} from "./report-performance"
import type { RevenueRefundMode } from "./store-revenue"

const REPORT_DATA_CACHE_TTL_MS = 60_000
const reportDataCache = new Map<string, { expiresAt: number; data: Awaited<ReturnType<typeof loadStudioReportData>> }>()

function reportDataCacheKey(args: {
  studioId: string
  reportVersion?: number
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
  fastMode?: boolean
}) {
  return [
    args.studioId,
    args.reportVersion ?? 0,
    args.fastMode ? "fast" : "full",
    args.startDate.toISOString(),
    args.reportEndDate.toISOString(),
    args.previousStartDate.toISOString(),
    args.locationId || "all",
    args.currency || "all",
  ].join(":")
}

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
  reportVersion?: number
  fastMode?: boolean
}) {
  const { studioId, days, startDate, reportEndDate, previousStartDate, locationId, currency, displayCurrency, refundMode, reportVersion, fastMode } = args
  const timer = createReportPerformanceTimer()

  try {
    if (fastMode) {
      const response = await timeReportStep(timer, "fast_aggregate", () =>
        buildFastStudioReportResponse({
          studioId,
          days,
          startDate,
          reportEndDate,
          previousStartDate,
          locationId,
          displayCurrency,
          refundMode,
        })
      )
      applyReportPerformanceHeaders(response, timer)
      console.info("studio report performance", reportPerformanceLogPayload({ ...args, partial: false, timer }))
      return response
    }

    const dataKey = reportDataCacheKey({ studioId, reportVersion, fastMode, startDate, reportEndDate, previousStartDate, locationId, currency })
    const cachedData = reportDataCache.get(dataKey)
    const data = cachedData && cachedData.expiresAt > Date.now()
      ? cachedData.data
      : await timeReportStep(timer, "load", async () => {
        const loaded = await loadStudioReportData({
          studioId,
          startDate,
          reportEndDate,
          previousStartDate,
          locationId,
          currency,
          fastMode,
        })
        reportDataCache.set(dataKey, { expiresAt: Date.now() + REPORT_DATA_CACHE_TTL_MS, data: loaded })
        return loaded
      })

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
        fastMode,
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

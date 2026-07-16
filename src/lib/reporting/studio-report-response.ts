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

type StudioReportResponseArgs = {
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
  timeZone?: string
}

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

async function buildFullStudioReportResponse(
  args: StudioReportResponseArgs,
  timer: ReturnType<typeof createReportPerformanceTimer>,
  labels = { load: "load", build: "build" }
) {
  const { studioId, days, startDate, reportEndDate, previousStartDate, locationId, currency, displayCurrency, refundMode, reportVersion, fastMode, timeZone } = args

  const dataKey = reportDataCacheKey({ studioId, reportVersion, fastMode, startDate, reportEndDate, previousStartDate, locationId, currency })
  const cachedData = reportDataCache.get(dataKey)
  const data = cachedData && cachedData.expiresAt > Date.now()
    ? cachedData.data
    : await timeReportStep(timer, labels.load, async () => {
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

  return timeReportStep(timer, labels.build, () =>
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
      timeZone: timeZone || "UTC",
      data,
    })
  )
}

export async function buildStudioReportResponse(args: StudioReportResponseArgs) {
  const { studioId, days, startDate, reportEndDate, previousStartDate, locationId, currency, displayCurrency, refundMode, fastMode, timeZone } = args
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
          currency,
          displayCurrency,
          refundMode,
          timeZone: timeZone || "UTC",
        })
      )
      applyReportPerformanceHeaders(response, timer)
      console.info("studio report performance", reportPerformanceLogPayload({ ...args, partial: false, timer }))
      return response
    }

    const response = await buildFullStudioReportResponse(args, timer)
    applyReportPerformanceHeaders(response, timer)
    console.info("studio report performance", reportPerformanceLogPayload({ ...args, timer }))
    return response
  } catch (error) {
    if (fastMode) {
      console.warn("Fast custom reports payload failed; retrying with full report builder:", error)
      try {
        const fullResponse = await buildFullStudioReportResponse(
          { ...args, fastMode: false },
          timer,
          { load: "full_after_fast_failure_load", build: "full_after_fast_failure_build" }
        )
        applyReportPerformanceHeaders(fullResponse, timer)
        console.info("studio report performance", {
          ...reportPerformanceLogPayload({ ...args, partial: false, timer }),
          recoveredFromFastMode: true,
        })
        return fullResponse
      } catch (fullError) {
        console.error("Failed to load full reports payload after fast custom reports retry:", fullError)
      }
    } else {
      console.error("Failed to load full reports payload:", error)
    }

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

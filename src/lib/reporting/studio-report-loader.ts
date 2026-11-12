import { settleAll } from "@/lib/db-query-mode"
import { fetchMarketingAndSocialInputs } from "./marketing-social-query"
import { fetchStudioReportBaseData } from "./studio-report-base-query"
import { fetchActiveClientVisitRows } from "./retention-composition"

const STUDIO_REPORT_DATA_TTL_MS = 120_000
const MAX_STUDIO_REPORT_DATA_CACHE_ENTRIES = 50
const studioReportDataCache = new Map<
  string,
  {
    expiresAt: number
    data?: Awaited<ReturnType<typeof loadStudioReportDataUncached>>
    promise?: Promise<Awaited<ReturnType<typeof loadStudioReportDataUncached>>>
  }
>()

function studioReportDataCacheKey(args: {
  studioId: string
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
  fastMode?: boolean
}) {
  return [
    args.studioId,
    args.fastMode ? "fast" : "full",
    args.startDate.toISOString(),
    args.reportEndDate.toISOString(),
    args.previousStartDate.toISOString(),
    args.locationId || "all",
    args.currency || "all",
  ].join(":")
}

export async function loadStudioReportData(args: {
  studioId: string
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
  fastMode?: boolean
}) {
  const cacheKey = studioReportDataCacheKey(args)
  const now = Date.now()
  const cached = studioReportDataCache.get(cacheKey)
  if (cached?.data && cached.expiresAt > now) {
    return cached.data
  }
  if (cached?.promise) return cached.promise

  const promise = loadStudioReportDataUncached(args)
    .then((data) => {
      pruneStudioReportDataCache()
      studioReportDataCache.set(cacheKey, { expiresAt: Date.now() + STUDIO_REPORT_DATA_TTL_MS, data })
      return data
    })
    .catch((error) => {
      studioReportDataCache.delete(cacheKey)
      throw error
    })
  studioReportDataCache.set(cacheKey, { expiresAt: now + STUDIO_REPORT_DATA_TTL_MS, promise })
  return promise
}

function pruneStudioReportDataCache() {
  const now = Date.now()
  for (const [key, entry] of studioReportDataCache.entries()) {
    if (!entry.promise && entry.expiresAt <= now) studioReportDataCache.delete(key)
  }

  while (studioReportDataCache.size >= MAX_STUDIO_REPORT_DATA_CACHE_ENTRIES) {
    const oldestKey = studioReportDataCache.keys().next().value
    if (!oldestKey) return
    studioReportDataCache.delete(oldestKey)
  }
}

async function loadStudioReportDataUncached(args: {
  studioId: string
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
  fastMode?: boolean
}) {
  const { studioId, startDate, reportEndDate, previousStartDate, locationId, currency, fastMode = false } = args

  const activityLookbackStart = new Date(reportEndDate)
  activityLookbackStart.setDate(activityLookbackStart.getDate() - 365)

  const [base, marketingSocial, activeClientVisitRows] = await settleAll([
    fetchStudioReportBaseData({
      studioId,
      startDate,
      reportEndDate,
      previousStartDate,
      locationId,
      currency,
    }),
    fastMode
      ? Promise.resolve({
          periodMessages: [],
          previousPeriodMessages: [],
          reminderAutomations: [],
          winbackAutomations: [],
          activeSocialFlows: 0,
          totalSocialTriggered: 0,
          totalSocialResponded: 0,
          totalSocialBooked: 0,
        })
      : fetchMarketingAndSocialInputs({
          studioId,
          startDate,
          reportEndDate,
          previousStartDate,
        }),
    fastMode
      ? Promise.resolve([])
      : fetchActiveClientVisitRows({
          studioId,
          activityLookbackStart,
          reportEndDate,
          locationId,
        }),
  ])

  return {
    ...base,
    ...marketingSocial,
    activeClientVisitRows,
  }
}

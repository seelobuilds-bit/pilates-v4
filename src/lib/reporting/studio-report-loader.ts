import { fetchMarketingAndSocialInputs } from "./marketing-social-query"
import { fetchStudioReportBaseData } from "./studio-report-base-query"
import { fetchActiveClientVisitRows } from "./retention-composition"

const STUDIO_REPORT_DATA_TTL_MS = 120_000
const studioReportDataCache = new Map<string, { expiresAt: number; data: Awaited<ReturnType<typeof loadStudioReportDataUncached>> }>()

function studioReportDataCacheKey(args: {
  studioId: string
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
}) {
  return [
    args.studioId,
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
}) {
  const cacheKey = studioReportDataCacheKey(args)
  const cached = studioReportDataCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data
  }

  const data = await loadStudioReportDataUncached(args)
  studioReportDataCache.set(cacheKey, { expiresAt: Date.now() + STUDIO_REPORT_DATA_TTL_MS, data })
  return data
}

async function loadStudioReportDataUncached(args: {
  studioId: string
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  locationId?: string
  currency?: string
}) {
  const { studioId, startDate, reportEndDate, previousStartDate, locationId, currency } = args

  const activityLookbackStart = new Date(reportEndDate)
  activityLookbackStart.setDate(activityLookbackStart.getDate() - 365)

  const [base, marketingSocial, activeClientVisitRows] = await Promise.all([
    fetchStudioReportBaseData({
      studioId,
      startDate,
      reportEndDate,
      previousStartDate,
      locationId,
      currency,
    }),
    fetchMarketingAndSocialInputs({
      studioId,
      startDate,
      reportEndDate,
      previousStartDate,
    }),
    fetchActiveClientVisitRows({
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

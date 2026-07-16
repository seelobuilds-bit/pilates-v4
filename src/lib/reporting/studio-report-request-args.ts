import { resolveStudioReportRangeFromSearchParams } from "./studio-report-request"
import { normalizeRevenueRefundMode } from "./store-revenue"

export function buildStudioReportRequestArgs(
  studioId: string,
  searchParams: URLSearchParams,
  options: { timeZone?: string | null } = {}
) {
  const { days, startDate, reportEndDate, previousStartDate } =
    resolveStudioReportRangeFromSearchParams(searchParams, { timeZone: options.timeZone })
  const rawLocationId = searchParams.get("locationId")?.trim()
  const locationId = rawLocationId && rawLocationId !== "all" ? rawLocationId : undefined
  const rawCurrency = searchParams.get("currency")?.trim().toLowerCase()
  const currency = rawCurrency && rawCurrency !== "all" ? rawCurrency : undefined
  const rawDisplayCurrency = searchParams.get("displayCurrency")?.trim().toLowerCase()
  const displayCurrency = rawDisplayCurrency && rawDisplayCurrency !== "all" ? rawDisplayCurrency : undefined
  const refundMode = normalizeRevenueRefundMode(searchParams.get("revenueMode")?.trim())
  const hasCustomRange = Boolean(searchParams.get("startDate") && searchParams.get("endDate"))
  const fastMode = hasCustomRange && searchParams.get("full") !== "true"
  return {
    studioId,
    days,
    startDate,
    reportEndDate,
    previousStartDate,
    locationId,
    currency,
    displayCurrency,
    refundMode,
    fastMode,
    timeZone: options.timeZone || "UTC",
  }
}

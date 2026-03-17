import { resolveStudioReportRangeFromSearchParams } from "./studio-report-request"

export function buildStudioReportRequestArgs(studioId: string, searchParams: URLSearchParams) {
  const { days, startDate, reportEndDate, previousStartDate } =
    resolveStudioReportRangeFromSearchParams(searchParams)
  const rawLocationId = searchParams.get("locationId")?.trim()
  const locationId = rawLocationId && rawLocationId !== "all" ? rawLocationId : undefined
  return {
    studioId,
    days,
    startDate,
    reportEndDate,
    previousStartDate,
    locationId,
  }
}

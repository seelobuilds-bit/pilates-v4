import type { ReportRangeInput } from "./date-range"

export function resolveMobileReportRangeInputFromSearchParams(searchParams: URLSearchParams): ReportRangeInput {
  const input: ReportRangeInput = {
    days: searchParams.get("days"),
    startDate: searchParams.get("startDate"),
    endDate: searchParams.get("endDate"),
    locationId: searchParams.get("locationId"),
    currency: searchParams.get("currency"),
  }
  const displayCurrency = searchParams.get("displayCurrency")
  if (displayCurrency) input.displayCurrency = displayCurrency
  return input
}

export function resolveMobileReportRangeInputFromBody(body: unknown): ReportRangeInput {
  const candidate = body && typeof body === "object" ? (body as Record<string, unknown>) : null
  const input: ReportRangeInput = {
    days: candidate?.days != null ? String(candidate.days) : null,
    startDate: candidate?.startDate != null ? String(candidate.startDate) : null,
    endDate: candidate?.endDate != null ? String(candidate.endDate) : null,
    locationId: candidate?.locationId != null ? String(candidate.locationId) : null,
    currency: candidate?.currency != null ? String(candidate.currency) : null,
  }
  if (candidate?.displayCurrency != null) input.displayCurrency = String(candidate.displayCurrency)
  return input
}

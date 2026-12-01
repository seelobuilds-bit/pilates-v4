import { buildStudioReportRequestArgs } from "@/lib/reporting/studio-report-request-args"
import { buildStudioReportResponse } from "@/lib/reporting/studio-report-response"
import { isPartialReportPayload } from "@/lib/reporting/studio-report-partial-payload"
import {
  isReportSnapshotFresh,
  readStudioReportSnapshot,
  readStudioReportVersion,
  studioReportSnapshotCacheKey,
} from "@/lib/reporting/studio-report-snapshots"
import { addReportTimeZoneToSearchParams, resolveStudioReportTimeZone } from "@/lib/reporting/studio-report-timezone"

// The assistant's figures ARE the Reports page's figures: the same request (all locations,
// any number of days up to a year, as the page's own address accepts), the same saved copy when a fresh one exists, the same builder
// when not. Read-only: nothing is saved or changed here. The studio id comes from the session.

/** Any whole number of days back from today, up to a year: the same range Reports itself accepts. */
export const ASSISTANT_MAX_DAYS = 365
export type AssistantPeriodDays = number

export const ASSISTANT_SECTIONS = ["overview", "revenue", "clients", "retention", "classes", "bookings", "instructors", "marketing", "trends"] as const
export type AssistantSection = (typeof ASSISTANT_SECTIONS)[number]

export type StudioReportPayload = {
  revenue?: unknown
  clients?: { total?: number; new?: number; active?: number; churned?: number }
  instructors?: unknown
  retention?: {
    atRiskClients?: number
    atRiskList?: Array<{ name?: string; lastVisit?: string; visits?: number; status?: string }>
    membershipBreakdown?: Array<{ type?: string; count?: number; percent?: number }>
    churnReasons?: Array<{ reason?: string; count?: number }>
    cohortRetention?: Array<{ cohort?: string; retained?: number }>
    churnRate?: number
    churnDefinition?: string
  }
  classes?: unknown
  bookings?: { cancelled?: number } & Record<string, unknown>
  marketing?: unknown
  series?: unknown
  range?: { days?: number; startDate?: string; endDate?: string }
  partial?: boolean
}

export function isAssistantPeriodDays(value: unknown): value is AssistantPeriodDays {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= ASSISTANT_MAX_DAYS
}

export function periodLabel(days: AssistantPeriodDays) {
  if (days === 365) return "Last year"
  return days === 1 ? "Last day" : `Last ${days} days`
}

/** Where on Reports the same figures are shown. */
export function reportsLinkFor(section: AssistantSection) {
  const tab: Partial<Record<AssistantSection, string>> = {
    revenue: "revenue",
    classes: "utilisation",
    instructors: "instructors",
    retention: "retention",
    clients: "retention",
    marketing: "marketing",
  }
  return tab[section] ? `/studio/reports?tab=${tab[section]}` : "/studio/reports"
}

export async function loadStudioReportForAssistant(studioId: string, days: AssistantPeriodDays) {
  const params = new URLSearchParams({ days: String(days) })
  const timeZone = await resolveStudioReportTimeZone(studioId, params)
  const reportVersion = await readStudioReportVersion(studioId)
  const snapshot = await readStudioReportSnapshot(
    studioReportSnapshotCacheKey(studioId, addReportTimeZoneToSearchParams(params, timeZone))
  )
  if (snapshot && snapshot.version === reportVersion && isReportSnapshotFresh(snapshot) && !isPartialReportPayload(snapshot.payload)) {
    return { payload: snapshot.payload as StudioReportPayload, timeZone, partial: false }
  }
  // Awaited to the end on purpose: a report left running after the answer has gone out
  // would hold database connections (the 12 Nov jam).
  const response = await buildStudioReportResponse({
    ...buildStudioReportRequestArgs(studioId, params, { timeZone }),
    reportVersion,
  })
  const payload = (await response.json()) as StudioReportPayload
  return { payload, timeZone, partial: isPartialReportPayload(payload) }
}

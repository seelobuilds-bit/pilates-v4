import { getDatePartsInTimeZone, isDateOnly, normalizeTimeZone, zonedDateTimeToUtc } from "../timezone"

const DAY_IN_MS = 1000 * 60 * 60 * 24

export type ReportRangeInput = {
  days?: string | null
  startDate?: string | null
  endDate?: string | null
}

export type ResolvedReportRange = {
  days: number
  startDate: Date
  reportEndDate: Date
  previousStartDate: Date
  responseEndDate: Date
}

export type EntityReportDateRange = {
  days: number
  startDate: Date
  endDate: Date
}

export type ReportRangePayload = {
  days: number
  startDate: string
  endDate: string
}

export const DEFAULT_REPORT_PERIOD_DAYS = 30
export const MAX_REPORT_PERIOD_DAYS = 365
// 1 is the iPhone app's "Today" button; without it the server fell back to 30 days.
export const DEFAULT_MOBILE_ALLOWED_DAY_PRESETS = [1, 7, 30, 90] as const
export const DEFAULT_ENTITY_REPORT_PERIOD_DAYS = 30
export const DEFAULT_ENTITY_ALLOWED_DAY_PRESETS = [7, 30, 90] as const

type ResolveOptions = {
  defaultDays: number
  maxDays?: number
  allowedDays?: number[]
  now?: Date
  timeZone?: string | null
}

function shiftDateOnly(value: string, days: number) {
  const [year, month, day] = value.split("-").map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day + days, 12, 0, 0, 0))
  return `${shifted.getUTCFullYear()}-${(shifted.getUTCMonth() + 1)
    .toString()
    .padStart(2, "0")}-${shifted.getUTCDate().toString().padStart(2, "0")}`
}

function zonedDayStartUtc(date: string, timeZone: string) {
  return zonedDateTimeToUtc({ date, time: "00:00", timeZone })
}

function zonedExclusiveDayEndUtc(date: string, timeZone: string) {
  return zonedDayStartUtc(shiftDateOnly(date, 1), timeZone)
}

function resolveZonedReportRange(
  input: ReportRangeInput,
  options: ResolveOptions,
  timeZone: string
): ResolvedReportRange | null {
  const requestedStartDate = input.startDate || null
  const requestedEndDate = input.endDate || null
  const parsedStartDate = parseDateInput(requestedStartDate)
  const parsedEndDate = parseDateInput(requestedEndDate)

  if (
    requestedStartDate &&
    requestedEndDate &&
    isDateOnly(requestedStartDate) &&
    isDateOnly(requestedEndDate) &&
    parsedStartDate &&
    parsedEndDate &&
    parsedStartDate.getTime() <= parsedEndDate.getTime()
  ) {
    const days = Math.max(1, Math.round((parsedEndDate.getTime() - parsedStartDate.getTime()) / DAY_IN_MS) + 1)
    const startDate = zonedDayStartUtc(requestedStartDate, timeZone)
    const responseEndDate = zonedDayStartUtc(requestedEndDate, timeZone)
    const reportEndDate = zonedExclusiveDayEndUtc(requestedEndDate, timeZone)
    const previousStartDate = zonedDayStartUtc(shiftDateOnly(requestedStartDate, -days), timeZone)

    return {
      days,
      startDate,
      reportEndDate,
      previousStartDate,
      responseEndDate,
    }
  }

  if ((requestedStartDate && !requestedEndDate) || (!requestedStartDate && requestedEndDate)) {
    return null
  }

  const days = parseReportDays(input.days || null, options)
  const now = options.now ? new Date(options.now) : new Date()
  const responseEndDateOnly = getDatePartsInTimeZone(now, timeZone).date
  const startDateOnly = shiftDateOnly(responseEndDateOnly, -(days - 1))
  const previousStartDateOnly = shiftDateOnly(startDateOnly, -days)

  return {
    days,
    startDate: zonedDayStartUtc(startDateOnly, timeZone),
    reportEndDate: zonedExclusiveDayEndUtc(responseEndDateOnly, timeZone),
    previousStartDate: zonedDayStartUtc(previousStartDateOnly, timeZone),
    responseEndDate: zonedDayStartUtc(responseEndDateOnly, timeZone),
  }
}

export function parseDateInput(value: string | null | undefined) {
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed
}

export function parseReportDays(
  value: string | null | undefined,
  options: { defaultDays: number; maxDays?: number; allowedDays?: number[] }
) {
  if (!value) return options.defaultDays

  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return options.defaultDays

  if (Array.isArray(options.allowedDays) && options.allowedDays.length > 0) {
    return options.allowedDays.includes(parsed) ? parsed : options.defaultDays
  }

  const maxDays =
    typeof options.maxDays === 'number' && Number.isFinite(options.maxDays) ? options.maxDays : parsed
  return Math.min(maxDays, Math.max(1, parsed))
}

export function resolveReportRange(input: ReportRangeInput, options: ResolveOptions): ResolvedReportRange {
  const timeZone = normalizeTimeZone(options.timeZone)
  const zonedRange = timeZone ? resolveZonedReportRange(input, options, timeZone) : null
  if (zonedRange) return zonedRange

  const requestedStartDate = parseDateInput(input.startDate || null)
  const requestedEndDate = parseDateInput(input.endDate || null)

  if (
    requestedStartDate &&
    requestedEndDate &&
    requestedStartDate.getTime() <= requestedEndDate.getTime()
  ) {
    const startDate = new Date(requestedStartDate)
    const responseEndDate = new Date(requestedEndDate)
    const reportEndDate = new Date(requestedEndDate)
    reportEndDate.setUTCDate(reportEndDate.getUTCDate() + 1)

    const days = Math.max(1, Math.round((reportEndDate.getTime() - startDate.getTime()) / DAY_IN_MS))
    const previousStartDate = new Date(startDate)
    previousStartDate.setUTCDate(previousStartDate.getUTCDate() - days)

    return {
      days,
      startDate,
      reportEndDate,
      previousStartDate,
      responseEndDate,
    }
  }

  const days = parseReportDays(input.days || null, options)
  const responseEndDate = options.now ? new Date(options.now) : new Date()
  responseEndDate.setUTCHours(0, 0, 0, 0)
  const reportEndDate = new Date(responseEndDate)
  reportEndDate.setUTCDate(reportEndDate.getUTCDate() + 1)
  const startDate = new Date(responseEndDate)
  startDate.setUTCDate(startDate.getUTCDate() - (days - 1))
  const previousStartDate = new Date(startDate)
  previousStartDate.setUTCDate(previousStartDate.getUTCDate() - days)

  return {
    days,
    startDate,
    reportEndDate,
    previousStartDate,
    responseEndDate,
  }
}

export function resolveEntityReportDateRange(
  searchParams: URLSearchParams,
  options: { defaultDays: number; allowedDays: number[]; now?: Date }
): EntityReportDateRange {
  const requestedStartDate = parseDateInput(searchParams.get("startDate"))
  const requestedEndDate = parseDateInput(searchParams.get("endDate"))

  if (
    requestedStartDate &&
    requestedEndDate &&
    requestedStartDate.getTime() <= requestedEndDate.getTime()
  ) {
    const startDate = new Date(requestedStartDate)
    const endDate = new Date(requestedEndDate)
    endDate.setUTCHours(23, 59, 59, 999)
    const days =
      Math.max(1, Math.round((requestedEndDate.getTime() - requestedStartDate.getTime()) / DAY_IN_MS) + 1)
    return { days, startDate, endDate }
  }

  const days = parseReportDays(searchParams.get("days"), {
    defaultDays: options.defaultDays,
    allowedDays: options.allowedDays,
  })

  const responseEndDate = options.now ? new Date(options.now) : new Date()
  responseEndDate.setUTCHours(0, 0, 0, 0)
  const endDate = new Date(responseEndDate)
  endDate.setUTCHours(23, 59, 59, 999)
  const startDate = new Date(endDate)
  startDate.setUTCHours(0, 0, 0, 0)
  startDate.setUTCDate(startDate.getUTCDate() - (days - 1))

  return { days, startDate, endDate }
}

export function resolveDefaultEntityReportDateRange(searchParams: URLSearchParams) {
  return resolveEntityReportDateRange(searchParams, {
    defaultDays: DEFAULT_ENTITY_REPORT_PERIOD_DAYS,
    allowedDays: Array.from(DEFAULT_ENTITY_ALLOWED_DAY_PRESETS),
  })
}

export function resolveDefaultStudioReportRange(input: ReportRangeInput, options: { timeZone?: string | null; now?: Date } = {}) {
  return resolveReportRange(input, {
    defaultDays: DEFAULT_REPORT_PERIOD_DAYS,
    maxDays: MAX_REPORT_PERIOD_DAYS,
    now: options.now,
    timeZone: options.timeZone,
  })
}

export function resolveDefaultMobileReportRange(input: ReportRangeInput) {
  return resolveReportRange(input, {
    defaultDays: DEFAULT_REPORT_PERIOD_DAYS,
    allowedDays: Array.from(DEFAULT_MOBILE_ALLOWED_DAY_PRESETS),
  })
}

export function buildReportRangePayload(days: number, startDate: Date, endDate: Date): ReportRangePayload {
  return {
    days,
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
  }
}

export function isWithinInclusiveDateRange(value: Date, startDate: Date, endDate: Date) {
  return value >= startDate && value <= endDate
}

export function filterByInclusiveDateRange<T>(
  items: T[],
  getDate: (item: T) => Date,
  startDate: Date,
  endDate: Date
) {
  return items.filter((item) => isWithinInclusiveDateRange(getDate(item), startDate, endDate))
}

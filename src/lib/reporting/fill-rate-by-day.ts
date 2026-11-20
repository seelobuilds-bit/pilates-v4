// "Class fill rate by day": how full classes are on each day of the week, how
// that compares with the period before, and how each day moved week by week
// (or month by month for long periods). Pure: callers load one row per class.

import { getDatePartsInTimeZone, resolveClassSessionTimeZone } from "../timezone"
import { ratioPercentage, roundTo } from "./metrics"

export const FILL_RATE_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const

/** Longest period still shown week by week; anything longer is shown month by month. */
export const FILL_RATE_WEEKLY_MAX_DAYS = 92

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export type FillRateSessionRow = {
  startTime: Date
  capacity: number
  /** Places taken: confirmed, attended or no-show bookings. */
  attended: number
  /** The class's own time zone, then its location's. */
  timezone?: string | null
  locationTimezone?: string | null
}

export type FillRateDay = { day: string; fill: number; classes: number }

export type FillRateOverTimeRow = {
  /** "10 Nov" (week starting Monday 10 Nov) or "Nov 2026". */
  label: string
  /** First day of the week or month, YYYY-MM-DD. */
  start: string
  fill: number
  classes: number
  days: FillRateDay[]
}

export type FillRateOverTime = {
  unit: "week" | "month"
  rows: FillRateOverTimeRow[]
}

export type FillRateByDayReport = {
  byDay: FillRateDay[]
  /** The same days in the period of equal length just before. Null when it was not loaded. */
  byDayPrevious: FillRateDay[] | null
  /** Average fill of the period before, worked out like the headline average. */
  previousAverageFill: number | null
  byDayOverTime: FillRateOverTime
}

type Bucket = { fillTotal: number; classes: number }

function emptyWeek() {
  return new Map<string, Bucket>(FILL_RATE_WEEKDAYS.map((day) => [day, { fillTotal: 0, classes: 0 }]))
}

function toDays(week: Map<string, Bucket>): FillRateDay[] {
  return FILL_RATE_WEEKDAYS.map((day) => {
    const bucket = week.get(day) || { fillTotal: 0, classes: 0 }
    return {
      day,
      fill: bucket.classes > 0 ? roundTo(bucket.fillTotal / bucket.classes, 0) : 0,
      classes: bucket.classes,
    }
  })
}

function shiftDate(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + days, 12)).toISOString().slice(0, 10)
}

function dayLabel(date: string) {
  const [, month, day] = date.split("-").map(Number)
  return `${day} ${MONTHS[month - 1]}`
}

function sessionLocalDay(session: FillRateSessionRow, reportTimeZone: string) {
  const timeZone = resolveClassSessionTimeZone({
    classSessionTimeZone: session.timezone,
    locationTimeZone: session.locationTimezone,
    studioTimeZone: reportTimeZone,
    country: null,
  })
  const parts = getDatePartsInTimeZone(session.startTime, timeZone)
  return { date: parts.date, weekday: parts.weekdayShort.slice(0, 3) }
}

/** Each class counts once, however big it is: the same rule as the headline fill rate. */
function sessionFill(session: FillRateSessionRow) {
  return ratioPercentage(Math.max(0, session.attended), session.capacity, 0)
}

/** The headline "average fill": every class counts once, however big it is. */
export function averageClassFill(sessions: FillRateSessionRow[]) {
  if (sessions.length === 0) return 0
  const total = sessions.reduce(
    (sum, session) => sum + ratioPercentage(Math.max(0, session.attended), session.capacity, 4),
    0
  )
  return roundTo(total / sessions.length, 0)
}

function byWeekday(sessions: FillRateSessionRow[], reportTimeZone: string) {
  const week = emptyWeek()
  for (const session of sessions) {
    const { weekday } = sessionLocalDay(session, reportTimeZone)
    const bucket = week.get(weekday)
    if (!bucket) continue
    bucket.fillTotal += sessionFill(session)
    bucket.classes += 1
  }
  return toDays(week)
}

function overTime(sessions: FillRateSessionRow[], reportTimeZone: string, unit: FillRateOverTime["unit"]) {
  const periods = new Map<string, { week: Map<string, Bucket>; fillTotal: number; classes: number }>()
  for (const session of sessions) {
    const { date, weekday } = sessionLocalDay(session, reportTimeZone)
    const weekdayIndex = FILL_RATE_WEEKDAYS.indexOf(weekday as (typeof FILL_RATE_WEEKDAYS)[number])
    if (weekdayIndex < 0) continue
    const start = unit === "week" ? shiftDate(date, -weekdayIndex) : `${date.slice(0, 7)}-01`
    const period = periods.get(start) || { week: emptyWeek(), fillTotal: 0, classes: 0 }
    const fill = sessionFill(session)
    const bucket = period.week.get(weekday)!
    bucket.fillTotal += fill
    bucket.classes += 1
    period.fillTotal += fill
    period.classes += 1
    periods.set(start, period)
  }

  const rows = Array.from(periods.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([start, period]) => ({
      label:
        unit === "week"
          ? dayLabel(start)
          : `${MONTHS[Number(start.slice(5, 7)) - 1]} ${start.slice(0, 4)}`,
      start,
      fill: period.classes > 0 ? roundTo(period.fillTotal / period.classes, 0) : 0,
      classes: period.classes,
      days: toDays(period.week),
    }))
  return { unit, rows }
}

export function buildFillRateByDayReport(args: {
  sessions: FillRateSessionRow[]
  previousSessions?: FillRateSessionRow[] | null
  reportTimeZone: string
  /** Length of the selected period, to choose weeks or months. */
  periodDays: number
}): FillRateByDayReport {
  const { sessions, previousSessions, reportTimeZone, periodDays } = args
  const unit: FillRateOverTime["unit"] = periodDays > FILL_RATE_WEEKLY_MAX_DAYS ? "month" : "week"
  return {
    byDay: byWeekday(sessions, reportTimeZone),
    byDayPrevious: previousSessions ? byWeekday(previousSessions, reportTimeZone) : null,
    previousAverageFill: previousSessions && previousSessions.length > 0 ? averageClassFill(previousSessions) : null,
    byDayOverTime: overTime(sessions, reportTimeZone, unit),
  }
}

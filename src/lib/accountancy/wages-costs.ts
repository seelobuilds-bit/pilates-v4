import { db } from "@/lib/db"
import { NOT_CANCELLED_BY_STUDIO } from "@/lib/class-capacity"
import { resolveStudioTimeZone } from "@/lib/timezone"
import { loadStudioBusinesses } from "./load-businesses"
import { toDateOnly } from "./money"
import {
  buildWageReport,
  monthsBetween,
  shiftDate,
  type StaffPayType,
  type StaffTimeKind,
  type WageProfile,
  type WageReport,
  type WageTimeEntry,
  summariseWageCosts,
  wageDataWindow,
} from "./wages"
import { buildWagesCsv } from "./wages-csv"

// CONTRACT between the Wages tab and the profit/VAT reports + the accountant's monthly pack.
// Keep the exported names and fields (adding fields is fine). The pay rules live in ./wages.ts.

export type WageCostRow = {
  /** YYYY-MM */
  month: string
  /** lower-case currency code = the business key */
  currency: string
  people: number
  hours: number
  /** Pay for hours worked and classes taught, before holiday pay. */
  basePayMinor: number
  /** Holiday pay paid out for holiday hours taken in the month. */
  holidayPayMinor: number
  /** Employer's PRSI / National Insurance / pension on top. */
  employerCostMinor: number
  /** basePay + holidayPay + employerCost: the month's wage cost for the profit report. */
  totalMinor: number
}

export type WageEntryRecord = WageTimeEntry & { id: string; note: string | null }

export type LoadedWageReport = WageReport & {
  timeZone: string
  months: string[]
  profiles: WageProfile[]
  /** Every time entry in the months asked for (not the look-back weeks). */
  entries: WageEntryRecord[]
}

type ProfileRow = {
  id: string
  displayName: string
  role: string | null
  payType: StaffPayType
  hourlyRateMinor: number | null
  perClassRateMinor: number | null
  annualSalaryMinor: number | null
  currency: string
  holidayAccrualPercent: number
  employerCostPercent: number
  countClassesAsHours: boolean
  startDate: Date | null
  endDate: Date | null
  isActive: boolean
  teacherId: string | null
}

export function toWageProfile(row: ProfileRow): WageProfile {
  return {
    ...row,
    currency: row.currency.toLowerCase(),
    startDate: row.startDate ? toDateOnly(row.startDate) : null,
    endDate: row.endDate ? toDateOnly(row.endDate) : null,
  }
}

export const WAGE_PROFILE_SELECT = {
  id: true,
  displayName: true,
  role: true,
  payType: true,
  hourlyRateMinor: true,
  perClassRateMinor: true,
  annualSalaryMinor: true,
  currency: true,
  holidayAccrualPercent: true,
  employerCostPercent: true,
  countClassesAsHours: true,
  startDate: true,
  endDate: true,
  isActive: true,
  teacherId: true,
} as const

/** The studio's time zone: months, days and "today" on the Wages tab follow it. */
export async function loadStudioTimeZone(studioId: string) {
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { timezone: true, country: true } })
  return resolveStudioTimeZone({ studioTimeZone: studio?.timezone, country: studio?.country })
}

/** Everyone's wages for each month in the range (four queries however many months). */
export async function loadWageReport(
  studioId: string,
  range: { fromMonth: string; toMonth: string },
  now = new Date()
): Promise<LoadedWageReport> {
  const months = monthsBetween(range.fromMonth, range.toMonth)
  const timeZone = await loadStudioTimeZone(studioId)
  if (months.length === 0) return { timeZone, months, profiles: [], entries: [], people: [], balances: [], taught: new Map() }

  const { fromDate, toDate } = wageDataWindow(months[0], months[months.length - 1])
  const profiles = (await db.staffWageProfile.findMany({ where: { studioId }, select: WAGE_PROFILE_SELECT })).map(toWageProfile)
  const teacherIds = [...new Set(profiles.map((profile) => profile.teacherId).filter((id): id is string => Boolean(id)))]

  const [entryRows, sessionRows] = await Promise.all([
    profiles.length === 0
      ? Promise.resolve([])
      : db.staffTimeEntry.findMany({
          where: { studioId, date: { gte: new Date(`${fromDate}T00:00:00.000Z`), lte: new Date(`${toDate}T00:00:00.000Z`) } },
          select: { id: true, profileId: true, date: true, kind: true, hours: true, note: true },
          orderBy: [{ date: "asc" }, { createdAt: "asc" }],
        }),
    teacherIds.length === 0
      ? Promise.resolve([])
      : db.classSession.findMany({
          where: {
            studioId,
            teacherId: { in: teacherIds },
            // A day either side; the exact local days are picked in ./wages.ts. Classes that
            // haven't started yet aren't taught yet, so this month's figures are "so far".
            startTime: {
              gte: new Date(`${shiftDate(fromDate, -1)}T00:00:00.000Z`),
              lt: new Date(Math.min(Date.parse(`${shiftDate(toDate, 2)}T00:00:00.000Z`), now.getTime())),
            },
            ...NOT_CANCELLED_BY_STUDIO,
          },
          select: { teacherId: true, startTime: true, endTime: true, notes: true, classType: { select: { name: true, duration: true } } },
        }),
  ])

  const allEntries: WageEntryRecord[] = entryRows.map((row) => ({
    id: row.id,
    profileId: row.profileId,
    date: toDateOnly(row.date),
    kind: row.kind as StaffTimeKind,
    hours: row.hours,
    note: row.note,
  }))
  const report = buildWageReport({
    profiles,
    entries: allEntries,
    sessions: sessionRows.map((row) => ({
      teacherId: row.teacherId,
      startTime: row.startTime,
      endTime: row.endTime,
      notes: row.notes,
      classTypeDurationMinutes: row.classType?.duration ?? null,
      className: row.classType?.name ?? null,
    })),
    timeZone,
    months,
  })
  const firstDay = `${months[0]}-01`
  return { ...report, timeZone, months, profiles, entries: allEntries.filter((entry) => entry.date >= firstDay) }
}

export async function loadWageCosts(studioId: string, range: { fromMonth: string; toMonth: string }): Promise<WageCostRow[]> {
  const report = await loadWageReport(studioId, range)
  return summariseWageCosts(report.people)
}

/** The wages spreadsheet (one line per person per month) for the accountant's pack. */
export async function loadWagesCsv(studioId: string, range: { fromMonth: string; toMonth: string }) {
  const [report, { businesses }] = await Promise.all([loadWageReport(studioId, range), loadStudioBusinesses(studioId)])
  const csv = buildWagesCsv(report.people, { businesses })
  return { csv, rows: csv.trim().split("\r\n").length - 1 }
}

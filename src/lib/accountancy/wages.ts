import { isCancelledByStudio } from "../class-capacity"
import { getCurrencyMinorUnitMultiplier, normalizeCurrencyCode } from "../currency-minor-units"
import type { WageCostRow } from "./wages-costs"

// Staff wages for Reports > Accountancy > Wages: pay that follows the classes a person taught,
// the other hours they worked and the holidays they took. Kept free of the database so the pay
// rules can be checked by scripts/tests/accountancy-wages-logic.ts. Money is whole cents/pence.
//
// Pay rules (per person, per month, rounded once at the end of each line):
// - By the hour: (taught class hours, if counted, + other hours worked) x hourly rate.
// - Per class: classes taught x per-class rate, + other hours worked x hourly rate when one is set.
// - Yearly salary: a twelfth of the salary, cut by days when they start or stop within the month.
// - Holiday pay: holiday hours x hourly rate. Per-class staff without an hourly rate get their
//   average pay per class hour over the 13 weeks before the month. Salary already covers holidays.
// - Sick days are recorded, not paid extra.
// - Employer costs on top (PRSI / National Insurance / pension) = (base + holiday pay) x percent.

export type StaffPayType = "HOURLY" | "PER_CLASS" | "SALARY"
export type StaffTimeKind = "WORKED" | "HOLIDAY" | "SICK" | "UNPAID_LEAVE"

export const STAFF_PAY_TYPES: readonly StaffPayType[] = ["HOURLY", "PER_CLASS", "SALARY"]
export const STAFF_TIME_KINDS: readonly StaffTimeKind[] = ["WORKED", "HOLIDAY", "SICK", "UNPAID_LEAVE"]

export const PAY_TYPE_LABELS: Record<StaffPayType, string> = {
  HOURLY: "By the hour",
  PER_CLASS: "Per class",
  SALARY: "Yearly salary",
}

export const TIME_KIND_LABELS: Record<StaffTimeKind, string> = {
  WORKED: "Hours worked",
  HOLIDAY: "Holiday",
  SICK: "Sick day",
  UNPAID_LEAVE: "Unpaid leave",
}

/** Weeks looked back to find a per-class person's average pay per hour for holiday pay. */
export const HOLIDAY_AVERAGE_WEEKS = 13

/**
 * Holiday pay that builds up on hours worked. Ireland: 8% of hours worked (up to 4 weeks a year).
 * UK: 12.07% for irregular hours and part-year workers (5.6 weeks / 46.4 weeks).
 */
export function defaultHolidayAccrualPercent(currency: string) {
  return normalizeCurrencyCode(currency) === "gbp" ? 12.07 : 8
}

export type WageProfile = {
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
  /** YYYY-MM-DD, inclusive. */
  startDate: string | null
  /** YYYY-MM-DD, inclusive: the last day they work. */
  endDate: string | null
  isActive: boolean
  teacherId: string | null
}

export type WageClassSession = {
  teacherId: string
  startTime: Date
  endTime: Date
  /** The class type's length in minutes, used when the session's own times look wrong. */
  classTypeDurationMinutes: number | null
  notes: string | null
}

export type WageTimeEntry = {
  profileId: string
  /** YYYY-MM-DD */
  date: string
  kind: StaffTimeKind
  hours: number
}

export type HolidayRateSource = "hourly" | "average" | "salary" | "none"

export type WagePersonMonth = {
  /** YYYY-MM */
  month: string
  profileId: string
  displayName: string
  role: string | null
  payType: StaffPayType
  currency: string
  classCount: number
  classHours: number
  /** Hours added by hand (not classes). */
  otherHours: number
  /** Hours that count as worked: class hours when counted, plus other hours. */
  hoursWorked: number
  holidayHours: number
  sickDays: number
  unpaidLeaveHours: number
  basePayMinor: number
  holidayPayMinor: number
  employerCostMinor: number
  totalMinor: number
  /** The pay per holiday hour used, in minor units; null when holiday is inside salary or unknown. */
  holidayRateMinor: number | null
  holidayRateSource: HolidayRateSource
  /** Plain warnings for the owner, e.g. a missing rate. */
  warnings: string[]
}

export type HolidayBalance = {
  profileId: string
  /** The leave year is the calendar year. */
  year: number
  /** Up to and including this day. */
  asOfDate: string
  hoursWorked: number
  accrualPercent: number
  builtUpHours: number
  takenHours: number
  leftHours: number
}

// ---------------------------------------------------------------------------------------------
// Dates. Date-only values are "YYYY-MM-DD" strings, compared as text.

const dateFormatters = new Map<string, Intl.DateTimeFormat>()

/** The calendar day (YYYY-MM-DD) a moment falls on in a time zone. */
export function localDateIn(moment: Date, timeZone: string) {
  let formatter = dateFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    dateFormatters.set(timeZone, formatter)
  }
  const parts = formatter.formatToParts(moment)
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "00"
  return `${read("year")}-${read("month")}-${read("day")}`
}

export function shiftDate(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

export function shiftMonth(month: string, delta: number) {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + delta, 1))
  return date.toISOString().slice(0, 7)
}

export function isMonthKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) return false
  const month = Number(value.slice(5, 7))
  return month >= 1 && month <= 12
}

export function daysInMonth(month: string) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
}

export function firstDayOf(month: string) {
  return `${month}-01`
}

export function lastDayOf(month: string) {
  return `${month}-${String(daysInMonth(month)).padStart(2, "0")}`
}

/** Every month from `fromMonth` to `toMonth`, inclusive (at most `limit`). */
export function monthsBetween(fromMonth: string, toMonth: string, limit = 36) {
  const months: string[] = []
  for (let month = fromMonth; month <= toMonth && months.length < limit; month = shiftMonth(month, 1)) months.push(month)
  return months
}

function maxDate(a: string, b: string | null) {
  return b && b > a ? b : a
}

function minDate(a: string, b: string | null) {
  return b && b < a ? b : a
}

/** Whether the person was on the books on this day. */
export function profileCoversDate(profile: Pick<WageProfile, "startDate" | "endDate">, date: string) {
  return (!profile.startDate || date >= profile.startDate) && (!profile.endDate || date <= profile.endDate)
}

/** Whether the person belongs in a month's wages. Someone stopped without an end date is left out. */
export function profileInMonth(profile: Pick<WageProfile, "startDate" | "endDate" | "isActive">, month: string) {
  if (!profile.isActive && !profile.endDate) return false
  return (!profile.startDate || profile.startDate <= lastDayOf(month)) && (!profile.endDate || profile.endDate >= firstDayOf(month))
}

/**
 * The local days the wage figures for `fromMonth`..`toMonth` need: the 13 weeks before the first
 * month (holiday pay averages) and the start of the last month's calendar year (holiday balance).
 */
export function wageDataWindow(fromMonth: string, toMonth: string) {
  const averageStart = shiftDate(firstDayOf(fromMonth), -HOLIDAY_AVERAGE_WEEKS * 7)
  const yearStart = `${toMonth.slice(0, 4)}-01-01`
  return { fromDate: averageStart < yearStart ? averageStart : yearStart, toDate: lastDayOf(toMonth) }
}

// ---------------------------------------------------------------------------------------------
// Classes taught.

/** Hours a class took: its own start and end times, else the class type's length. */
export function classDurationHours(session: Pick<WageClassSession, "startTime" | "endTime" | "classTypeDurationMinutes">) {
  const ms = session.endTime.getTime() - session.startTime.getTime()
  if (Number.isFinite(ms) && ms > 0 && ms <= 24 * 60 * 60 * 1000) return ms / (60 * 60 * 1000)
  const minutes = session.classTypeDurationMinutes
  return minutes && minutes > 0 ? minutes / 60 : 1
}

export type TaughtClass = { teacherId: string; date: string; hours: number }

/** Classes that happened (not cancelled by the studio), dated in the studio's time zone. */
export function prepareTaughtClasses(sessions: readonly WageClassSession[], timeZone: string): Map<string, TaughtClass[]> {
  const byTeacher = new Map<string, TaughtClass[]>()
  for (const session of sessions) {
    if (isCancelledByStudio(session.notes)) continue
    const taught = { teacherId: session.teacherId, date: localDateIn(session.startTime, timeZone), hours: classDurationHours(session) }
    const list = byTeacher.get(session.teacherId)
    if (list) list.push(taught)
    else byTeacher.set(session.teacherId, [taught])
  }
  return byTeacher
}

/** Classes a person taught between two local days (inclusive) while they were on the books. */
export function classesTaughtBetween(
  profile: Pick<WageProfile, "teacherId" | "startDate" | "endDate">,
  taughtByTeacher: ReadonlyMap<string, readonly TaughtClass[]>,
  fromDate: string,
  toDate: string
) {
  let count = 0
  let hours = 0
  if (!profile.teacherId) return { count, hours }
  for (const taught of taughtByTeacher.get(profile.teacherId) ?? []) {
    if (taught.date < fromDate || taught.date > toDate || !profileCoversDate(profile, taught.date)) continue
    count += 1
    hours += taught.hours
  }
  return { count, hours }
}

// ---------------------------------------------------------------------------------------------
// Pay.

/** A month of yearly salary: a twelfth, cut by the days they were on the books. Not rounded. */
export function salaryForMonth(annualSalaryMinor: number, month: string, startDate: string | null, endDate: string | null) {
  const from = maxDate(firstDayOf(month), startDate)
  const to = minDate(lastDayOf(month), endDate)
  if (to < from) return 0
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  return ((annualSalaryMinor / 12) * days) / daysInMonth(month)
}

/** Average pay per class hour for per-class staff; null when they taught nothing. Not rounded. */
export function averageClassPayPerHour(perClassRateMinor: number | null, classes: { count: number; hours: number }) {
  if (!perClassRateMinor || classes.hours <= 0) return null
  return (classes.count * perClassRateMinor) / classes.hours
}

function sumHours(entries: readonly WageTimeEntry[], kind: StaffTimeKind) {
  return entries.reduce((total, entry) => (entry.kind === kind ? total + entry.hours : total), 0)
}

function roundHours(hours: number) {
  return Math.round(hours * 100) / 100
}

export function computePersonMonth(
  profile: WageProfile,
  month: string,
  input: {
    classes: { count: number; hours: number }
    /** This person's entries in this month. */
    entries: readonly WageTimeEntry[]
    /** Classes taught in the 13 weeks before the month (holiday pay for per-class staff). */
    averageWindowClasses?: { count: number; hours: number }
  }
): WagePersonMonth {
  const warnings: string[] = []
  const otherHours = sumHours(input.entries, "WORKED")
  const holidayHours = sumHours(input.entries, "HOLIDAY")
  const unpaidLeaveHours = sumHours(input.entries, "UNPAID_LEAVE")
  const sickDays = new Set(input.entries.filter((entry) => entry.kind === "SICK").map((entry) => entry.date)).size
  const countedClassHours = profile.countClassesAsHours ? input.classes.hours : 0
  const hoursWorked = countedClassHours + otherHours
  const hourly = profile.hourlyRateMinor && profile.hourlyRateMinor > 0 ? profile.hourlyRateMinor : null

  let base = 0
  let holidayRate: number | null = null
  let holidayRateSource: HolidayRateSource = "none"

  if (profile.payType === "HOURLY") {
    base = hoursWorked * (hourly ?? 0)
    holidayRate = hourly
    holidayRateSource = hourly ? "hourly" : "none"
    if (!hourly && (hoursWorked > 0 || holidayHours > 0)) warnings.push("No hourly rate set, so their hours are not paid.")
  } else if (profile.payType === "PER_CLASS") {
    const perClass = profile.perClassRateMinor && profile.perClassRateMinor > 0 ? profile.perClassRateMinor : 0
    base = input.classes.count * perClass + (hourly ? otherHours * hourly : 0)
    if (!perClass && input.classes.count > 0) warnings.push("No per-class rate set, so their classes are not paid.")
    if (!hourly && otherHours > 0) warnings.push("No hourly rate set, so their other hours are not paid.")
    if (hourly) {
      holidayRate = hourly
      holidayRateSource = "hourly"
    } else {
      const average =
        averageClassPayPerHour(perClass, input.averageWindowClasses ?? { count: 0, hours: 0 }) ??
        averageClassPayPerHour(perClass, input.classes)
      holidayRate = average
      holidayRateSource = average === null ? "none" : "average"
      if (average === null && holidayHours > 0) warnings.push("No classes taught recently, so their holiday pay can't be worked out.")
    }
  } else {
    base = profile.annualSalaryMinor ? salaryForMonth(profile.annualSalaryMinor, month, profile.startDate, profile.endDate) : 0
    holidayRateSource = "salary"
    if (!profile.annualSalaryMinor) warnings.push("No yearly salary set.")
  }

  const basePayMinor = Math.round(base)
  const holidayPayMinor = holidayRateSource === "salary" || holidayRate === null ? 0 : Math.round(holidayHours * holidayRate)
  const employerPercent = Number.isFinite(profile.employerCostPercent) && profile.employerCostPercent > 0 ? profile.employerCostPercent : 0
  const employerCostMinor = Math.round(((basePayMinor + holidayPayMinor) * employerPercent) / 100)

  return {
    month,
    profileId: profile.id,
    displayName: profile.displayName,
    role: profile.role,
    payType: profile.payType,
    currency: normalizeCurrencyCode(profile.currency),
    classCount: input.classes.count,
    classHours: roundHours(input.classes.hours),
    otherHours: roundHours(otherHours),
    hoursWorked: roundHours(hoursWorked),
    holidayHours: roundHours(holidayHours),
    sickDays,
    unpaidLeaveHours: roundHours(unpaidLeaveHours),
    basePayMinor,
    holidayPayMinor,
    employerCostMinor,
    totalMinor: basePayMinor + holidayPayMinor + employerCostMinor,
    holidayRateMinor: holidayRate === null ? null : Math.round(holidayRate),
    holidayRateSource,
    warnings,
  }
}

/** Holiday built up this calendar year (accrual % x hours worked) minus holiday taken, in hours. */
export function holidayBalance(
  profile: WageProfile,
  asOfDate: string,
  taughtByTeacher: ReadonlyMap<string, readonly TaughtClass[]>,
  entries: readonly WageTimeEntry[]
): HolidayBalance {
  const year = Number(asOfDate.slice(0, 4))
  const yearStart = `${year}-01-01`
  const workedFrom = maxDate(yearStart, profile.startDate)
  const workedTo = minDate(asOfDate, profile.endDate)
  const classes = classesTaughtBetween(profile, taughtByTeacher, workedFrom, workedTo)
  let otherHours = 0
  let takenHours = 0
  for (const entry of entries) {
    if (entry.profileId !== profile.id || entry.date < yearStart || entry.date > asOfDate) continue
    if (entry.kind === "WORKED" && entry.date >= workedFrom && entry.date <= workedTo) otherHours += entry.hours
    if (entry.kind === "HOLIDAY") takenHours += entry.hours
  }
  const hoursWorked = (profile.countClassesAsHours ? classes.hours : 0) + otherHours
  const accrualPercent = Number.isFinite(profile.holidayAccrualPercent) && profile.holidayAccrualPercent > 0 ? profile.holidayAccrualPercent : 0
  const builtUpHours = (hoursWorked * accrualPercent) / 100
  return {
    profileId: profile.id,
    year,
    asOfDate,
    hoursWorked: roundHours(hoursWorked),
    accrualPercent,
    builtUpHours: roundHours(builtUpHours),
    takenHours: roundHours(takenHours),
    leftHours: roundHours(builtUpHours - takenHours),
  }
}

export type WageReport = {
  people: WagePersonMonth[]
  /** Holiday balance at the end of the last month, for everyone in it. */
  balances: HolidayBalance[]
}

/** Everyone's pay for each month, plus holiday balances at the end of the last month. */
export function buildWageReport(input: {
  profiles: readonly WageProfile[]
  sessions: readonly WageClassSession[]
  entries: readonly WageTimeEntry[]
  timeZone: string
  months: readonly string[]
}): WageReport {
  const taughtByTeacher = prepareTaughtClasses(input.sessions, input.timeZone)
  const entriesByProfile = new Map<string, WageTimeEntry[]>()
  for (const entry of input.entries) {
    const list = entriesByProfile.get(entry.profileId)
    if (list) list.push(entry)
    else entriesByProfile.set(entry.profileId, [entry])
  }
  const sortedProfiles = [...input.profiles].sort((a, b) => a.displayName.localeCompare(b.displayName))

  const people: WagePersonMonth[] = []
  for (const month of input.months) {
    const from = firstDayOf(month)
    const to = lastDayOf(month)
    for (const profile of sortedProfiles) {
      if (!profileInMonth(profile, month)) continue
      const own = entriesByProfile.get(profile.id) ?? []
      people.push(
        computePersonMonth(profile, month, {
          classes: classesTaughtBetween(profile, taughtByTeacher, from, to),
          entries: own.filter((entry) => entry.date >= from && entry.date <= to),
          averageWindowClasses: classesTaughtBetween(profile, taughtByTeacher, shiftDate(from, -HOLIDAY_AVERAGE_WEEKS * 7), shiftDate(from, -1)),
        })
      )
    }
  }

  const lastMonth = input.months[input.months.length - 1]
  const balances = lastMonth
    ? sortedProfiles
        .filter((profile) => profileInMonth(profile, lastMonth))
        .map((profile) => holidayBalance(profile, lastDayOf(lastMonth), taughtByTeacher, entriesByProfile.get(profile.id) ?? []))
    : []
  return { people, balances }
}

const CURRENCY_ORDER = ["gbp", "eur"]

function currencyRank(currency: string) {
  const index = CURRENCY_ORDER.indexOf(currency)
  return index === -1 ? 99 : index
}

/** One row per month per currency (business). Euro and sterling are never added together. */
export function summariseWageCosts(people: readonly WagePersonMonth[]): WageCostRow[] {
  const rows = new Map<string, WageCostRow>()
  for (const person of people) {
    const key = `${person.month}|${person.currency}`
    const row = rows.get(key) ?? {
      month: person.month,
      currency: person.currency,
      people: 0,
      hours: 0,
      basePayMinor: 0,
      holidayPayMinor: 0,
      employerCostMinor: 0,
      totalMinor: 0,
    }
    row.people += 1
    row.hours = roundHours(row.hours + person.hoursWorked)
    row.basePayMinor += person.basePayMinor
    row.holidayPayMinor += person.holidayPayMinor
    row.employerCostMinor += person.employerCostMinor
    row.totalMinor += person.totalMinor
    rows.set(key, row)
  }
  return [...rows.values()].sort(
    (a, b) => a.month.localeCompare(b.month) || currencyRank(a.currency) - currencyRank(b.currency) || a.currency.localeCompare(b.currency)
  )
}

// ---------------------------------------------------------------------------------------------
// Prefill from the instructor's existing pay (read only).

export type TeacherPaySource = {
  engagementType: "CONTRACTOR" | "EMPLOYEE" | string
  payrollHourlyRate: number | null
  payrollAnnualSalary: number | null
  payRate: { type: "PER_CLASS" | "PER_HOUR" | "PER_STUDENT" | "PERCENTAGE" | string; rate: number } | null
}

export type SuggestedPay = {
  payType: StaffPayType
  hourlyRateMinor: number | null
  perClassRateMinor: number | null
  annualSalaryMinor: number | null
}

function toMinor(amount: number | null | undefined, currency: string) {
  if (amount == null || !Number.isFinite(amount) || amount <= 0) return null
  return Math.round(amount * getCurrencyMinorUnitMultiplier(currency))
}

/** A starting point from the instructor's pay rate or payroll details; null when there is none. */
export function suggestPayFromTeacher(teacher: TeacherPaySource, currency: string): SuggestedPay | null {
  const salary = toMinor(teacher.payrollAnnualSalary, currency)
  const payrollHourly = toMinor(teacher.payrollHourlyRate, currency)
  const rate = toMinor(teacher.payRate?.rate, currency)
  if (teacher.engagementType === "EMPLOYEE" && salary) {
    return { payType: "SALARY", hourlyRateMinor: payrollHourly, perClassRateMinor: null, annualSalaryMinor: salary }
  }
  if (teacher.payRate?.type === "PER_CLASS" && rate) {
    return { payType: "PER_CLASS", hourlyRateMinor: payrollHourly, perClassRateMinor: rate, annualSalaryMinor: null }
  }
  if (teacher.payRate?.type === "PER_HOUR" && rate) {
    return { payType: "HOURLY", hourlyRateMinor: rate, perClassRateMinor: null, annualSalaryMinor: null }
  }
  if (payrollHourly) return { payType: "HOURLY", hourlyRateMinor: payrollHourly, perClassRateMinor: null, annualSalaryMinor: null }
  if (salary) return { payType: "SALARY", hourlyRateMinor: null, perClassRateMinor: null, annualSalaryMinor: salary }
  return null
}

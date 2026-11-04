import assert from "node:assert/strict"
import {
  buildWageReport,
  classDurationHours,
  computePersonMonth,
  defaultHolidayAccrualPercent,
  holidayBalance,
  prepareTaughtClasses,
  profileInMonth,
  salaryForMonth,
  suggestPayFromTeacher,
  summariseWageCosts,
  wageDataWindow,
  type WageClassSession,
  type WageProfile,
  type WageTimeEntry,
} from "../../src/lib/accountancy/wages"
import { buildWagesCsv } from "../../src/lib/accountancy/wages-csv"

// Staff wages (Accountancy > Wages, Nov 2026): pay follows classes taught, other hours worked and
// holidays taken, per person per month, with euro and sterling kept apart.

const profile = (overrides: Partial<WageProfile> = {}): WageProfile => ({
  id: "p1",
  displayName: "Aoife",
  role: "Instructor",
  payType: "HOURLY",
  hourlyRateMinor: 2000,
  perClassRateMinor: null,
  annualSalaryMinor: null,
  currency: "eur",
  holidayAccrualPercent: 8,
  employerCostPercent: 0,
  countClassesAsHours: true,
  startDate: null,
  endDate: null,
  isActive: true,
  teacherId: "t1",
  ...overrides,
})

const session = (iso: string, minutes = 60, overrides: Partial<WageClassSession> = {}): WageClassSession => {
  const startTime = new Date(iso)
  return {
    teacherId: "t1",
    startTime,
    endTime: new Date(startTime.getTime() + minutes * 60_000),
    classTypeDurationMinutes: 50,
    notes: null,
    ...overrides,
  }
}

const entry = (date: string, kind: WageTimeEntry["kind"], hours: number, profileId = "p1"): WageTimeEntry => ({ profileId, date, kind, hours })

const DUBLIN = "Europe/Dublin"
const LONDON = "Europe/London"

// --- Defaults -------------------------------------------------------------------------------
assert.equal(defaultHolidayAccrualPercent("eur"), 8)
assert.equal(defaultHolidayAccrualPercent("GBP"), 12.07)

// --- Class length: own times, else the class type's length ----------------------------------
assert.equal(classDurationHours(session("2026-11-02T10:00:00Z", 45)), 0.75)
assert.equal(classDurationHours(session("2026-11-02T10:00:00Z", 0)), 50 / 60)

// --- By the hour: class hours (when counted) + other hours x rate ----------------------------
{
  const report = buildWageReport({
    profiles: [profile()],
    sessions: [session("2026-11-03T09:00:00Z"), session("2026-11-05T09:00:00Z", 90)],
    entries: [entry("2026-11-10", "WORKED", 3), entry("2026-11-12", "HOLIDAY", 4), entry("2026-11-13", "SICK", 0)],
    timeZone: DUBLIN,
    months: ["2026-11"],
  })
  const [aoife] = report.people
  assert.equal(aoife.classCount, 2)
  assert.equal(aoife.classHours, 2.5)
  assert.equal(aoife.otherHours, 3)
  assert.equal(aoife.hoursWorked, 5.5)
  assert.equal(aoife.basePayMinor, 11000)
  assert.equal(aoife.holidayHours, 4)
  assert.equal(aoife.holidayPayMinor, 8000)
  assert.equal(aoife.sickDays, 1)
  assert.equal(aoife.employerCostMinor, 0)
  assert.equal(aoife.totalMinor, 19000)

  const notCounted = computePersonMonth(profile({ countClassesAsHours: false }), "2026-11", {
    classes: { count: 2, hours: 2.5 },
    entries: [entry("2026-11-10", "WORKED", 3)],
  })
  assert.equal(notCounted.basePayMinor, 6000, "classes not counted as hours are not paid by the hour")
}

// --- Per class: classes x rate (+ other hours x hourly rate when set) ------------------------
{
  const perClass = profile({ payType: "PER_CLASS", perClassRateMinor: 3500, hourlyRateMinor: null })
  const month = computePersonMonth(perClass, "2026-11", { classes: { count: 10, hours: 10 }, entries: [entry("2026-11-04", "WORKED", 2)] })
  assert.equal(month.basePayMinor, 35000, "other hours are unpaid without an hourly rate")
  assert.ok(month.warnings.length > 0)
  const withHourly = computePersonMonth({ ...perClass, hourlyRateMinor: 1500 }, "2026-11", {
    classes: { count: 10, hours: 10 },
    entries: [entry("2026-11-04", "WORKED", 2), entry("2026-11-20", "HOLIDAY", 3)],
  })
  assert.equal(withHourly.basePayMinor, 35000 + 3000)
  assert.equal(withHourly.holidayPayMinor, 4500, "holiday at the hourly rate when one is set")
  assert.equal(withHourly.holidayRateSource, "hourly")
}

// --- Per class holiday pay: average pay per hour over the previous 13 weeks ------------------
{
  const perClass = profile({ payType: "PER_CLASS", perClassRateMinor: 3000, hourlyRateMinor: null })
  // 13 weeks before 1 Nov 2026 = 2 Aug .. 31 Oct. Twelve 45-minute classes in that window.
  const window = Array.from({ length: 12 }, (_, i) => session(`2026-09-${String(i + 1).padStart(2, "0")}T09:00:00Z`, 45))
  // One 60-minute class on 1 Aug is outside the window and must not change the average.
  const outside = session("2026-08-01T09:00:00Z", 60)
  const november = [session("2026-11-03T09:00:00Z", 60)]
  const report = buildWageReport({
    profiles: [perClass],
    sessions: [...window, outside, ...november],
    entries: [entry("2026-11-16", "HOLIDAY", 6)],
    timeZone: DUBLIN,
    months: ["2026-11"],
  })
  const [person] = report.people
  assert.equal(person.basePayMinor, 3000)
  // 12 x 30.00 over 9 hours = 40.00 an hour; 6 hours holiday = 240.00
  assert.equal(person.holidayRateSource, "average")
  assert.equal(person.holidayRateMinor, 4000)
  assert.equal(person.holidayPayMinor, 24000)

  const nothingRecent = computePersonMonth(perClass, "2026-11", {
    classes: { count: 0, hours: 0 },
    entries: [entry("2026-11-16", "HOLIDAY", 6)],
    averageWindowClasses: { count: 0, hours: 0 },
  })
  assert.equal(nothingRecent.holidayPayMinor, 0)
  assert.ok(nothingRecent.warnings.some((warning) => warning.includes("holiday pay")))
}

// --- Yearly salary: a twelfth, cut by days; holiday is inside the salary ---------------------
{
  const salaried = profile({ payType: "SALARY", annualSalaryMinor: 3_600_000, hourlyRateMinor: null })
  const full = computePersonMonth(salaried, "2026-11", { classes: { count: 5, hours: 5 }, entries: [entry("2026-11-09", "HOLIDAY", 8)] })
  assert.equal(full.basePayMinor, 300_000)
  assert.equal(full.holidayPayMinor, 0)
  assert.equal(full.holidayRateSource, "salary")
  // Starts 16 Nov: 15 of 30 days.
  assert.equal(computePersonMonth({ ...salaried, startDate: "2026-11-16" }, "2026-11", { classes: { count: 0, hours: 0 }, entries: [] }).basePayMinor, 150_000)
  // Leaves 10 Feb 2026: 10 of 28 days.
  assert.equal(Math.round(salaryForMonth(3_600_000, "2026-02", null, "2026-02-10")), Math.round((300_000 * 10) / 28))
  assert.equal(salaryForMonth(3_600_000, "2026-03", null, "2026-02-10"), 0)
  assert.equal(salaryForMonth(3_600_000, "2026-11", "2026-12-01", null), 0)
}

// --- Employer costs on top -------------------------------------------------------------------
{
  const month = computePersonMonth(profile({ employerCostPercent: 11.15 }), "2026-11", {
    classes: { count: 0, hours: 0 },
    entries: [entry("2026-11-02", "WORKED", 10), entry("2026-11-03", "HOLIDAY", 1)],
  })
  assert.equal(month.basePayMinor, 20000)
  assert.equal(month.holidayPayMinor, 2000)
  assert.equal(month.employerCostMinor, Math.round(22000 * 0.1115))
  assert.equal(month.totalMinor, 22000 + Math.round(22000 * 0.1115))
}

// --- Cancelled classes are not counted -------------------------------------------------------
{
  const report = buildWageReport({
    profiles: [profile()],
    sessions: [
      session("2026-11-03T09:00:00Z"),
      session("2026-11-04T09:00:00Z", 60, { notes: "[2026-11-01T10:00:00.000Z] Class cancelled by studio (bad weather)" }),
      session("2026-11-05T09:00:00Z", 60, { teacherId: "someone-else" }),
    ],
    entries: [],
    timeZone: DUBLIN,
    months: ["2026-11"],
  })
  assert.equal(report.people[0].classCount, 1)
  assert.equal(report.people[0].basePayMinor, 2000)
  assert.equal(prepareTaughtClasses([session("2026-11-04T09:00:00Z", 60, { notes: "Class cancelled by studio" })], DUBLIN).size, 0)
}

// --- Month boundaries in Irish / UK summer time ----------------------------------------------
{
  // 23:30 UTC on 30 June is 00:30 on 1 July in Dublin and London (summer time): a July class.
  // 23:30 UTC on 31 October is 23:30 on 31 October (winter time): an October class.
  const sessions = [session("2026-06-30T23:30:00Z"), session("2026-07-31T22:30:00Z"), session("2026-10-31T23:30:00Z")]
  for (const timeZone of [DUBLIN, LONDON]) {
    const report = buildWageReport({ profiles: [profile()], sessions, entries: [], timeZone, months: ["2026-06", "2026-07", "2026-10", "2026-11"] })
    const count = (month: string) => report.people.find((person) => person.month === month)?.classCount
    assert.equal(count("2026-06"), 0, `${timeZone}: 30 June 23:30 UTC is July`)
    // 30 June 23:30 UTC is 1 July; 31 July 22:30 UTC is 23:30 on 31 July: both July.
    assert.equal(count("2026-07"), 2, `${timeZone}: both summer-time edge classes are July`)
    assert.equal(count("2026-10"), 1, `${timeZone}: 31 Oct 23:30 UTC stays in October in winter time`)
    assert.equal(count("2026-11"), 0)
  }
  // In UTC the same June class would be June.
  const utc = buildWageReport({ profiles: [profile()], sessions, entries: [], timeZone: "UTC", months: ["2026-06"] }).people[0]
  assert.equal(utc.classCount, 1)
}

// --- Classes before someone started, and people who stopped ----------------------------------
{
  const report = buildWageReport({
    profiles: [profile({ startDate: "2026-11-04" })],
    sessions: [session("2026-11-03T09:00:00Z"), session("2026-11-05T09:00:00Z")],
    entries: [],
    timeZone: DUBLIN,
    months: ["2026-11"],
  })
  assert.equal(report.people[0].classCount, 1)
  assert.equal(profileInMonth(profile({ isActive: false, endDate: null }), "2026-11"), false)
  assert.equal(profileInMonth(profile({ isActive: false, endDate: "2026-11-15" }), "2026-11"), true)
  assert.equal(profileInMonth(profile({ isActive: false, endDate: "2026-10-31" }), "2026-11"), false)
  assert.equal(profileInMonth(profile({ startDate: "2026-12-01" }), "2026-11"), false)
}

// --- Holiday builds up: 8% (euro) and 12.07% (sterling) of hours worked this year ------------
{
  const taught = prepareTaughtClasses(
    [session("2025-12-20T10:00:00Z", 600), ...Array.from({ length: 10 }, (_, i) => session(`2026-0${(i % 9) + 1}-10T10:00:00Z`, 600))],
    DUBLIN
  )
  // 10 classes of 10 hours in 2026 = 100 hours; the December 2025 class is last leave year.
  const euro = holidayBalance(profile(), "2026-11-30", taught, [entry("2026-03-02", "HOLIDAY", 3), entry("2026-04-02", "WORKED", 25), entry("2025-12-30", "HOLIDAY", 8)])
  assert.equal(euro.hoursWorked, 125)
  assert.equal(euro.builtUpHours, 10)
  assert.equal(euro.takenHours, 3)
  assert.equal(euro.leftHours, 7)

  const sterling = holidayBalance(profile({ currency: "gbp", holidayAccrualPercent: 12.07 }), "2026-11-30", taught, [])
  assert.equal(sterling.hoursWorked, 100)
  assert.equal(sterling.builtUpHours, 12.07)
  assert.equal(sterling.leftHours, 12.07)

  // Started 1 June: only hours from then count.
  const lateStarter = holidayBalance(profile({ startDate: "2026-06-01" }), "2026-11-30", taught, [])
  assert.equal(lateStarter.hoursWorked, 40, "June, July, August, September = 4 classes of 10 hours")
}

// --- The data window covers the 13-week look-back and the leave year -------------------------
assert.deepEqual(wageDataWindow("2026-11", "2026-11"), { fromDate: "2026-01-01", toDate: "2026-11-30" })
assert.deepEqual(wageDataWindow("2026-02", "2026-03"), { fromDate: "2025-11-02", toDate: "2026-03-31" })

// --- Currencies kept apart --------------------------------------------------------------------
{
  const report = buildWageReport({
    profiles: [
      profile({ id: "p1", displayName: "Aoife", teacherId: "t1", currency: "eur" }),
      profile({ id: "p2", displayName: "Beth", teacherId: "t2", currency: "gbp", hourlyRateMinor: 1800, employerCostPercent: 10 }),
      profile({ id: "p3", displayName: "Cara", teacherId: null, currency: "eur", hourlyRateMinor: 1500 }),
    ],
    sessions: [session("2026-11-03T09:00:00Z"), session("2026-11-03T11:00:00Z", 60, { teacherId: "t2" })],
    entries: [entry("2026-11-10", "WORKED", 4, "p3")],
    timeZone: LONDON,
    months: ["2026-11"],
  })
  const costs = summariseWageCosts(report.people)
  assert.deepEqual(
    costs.map((row) => [row.currency, row.people, row.hours, row.basePayMinor, row.employerCostMinor, row.totalMinor]),
    [
      ["gbp", 1, 1, 1800, 180, 1980],
      ["eur", 2, 5, 2000 + 6000, 0, 8000],
    ]
  )

  const csv = buildWagesCsv(report.people, { businesses: [{ currency: "gbp", name: "Reformed Enniskillen" }, { currency: "eur", name: "Shapecrest - Donegal Town" }] })
  const lines = csv.trim().split("\r\n")
  assert.equal(lines.length, 4)
  assert.ok(lines[0].startsWith('"Month","Business","Currency","Person"'))
  assert.ok(lines.some((line) => line.includes('"Reformed Enniskillen","GBP","Beth"') && line.endsWith(",18.00,0.00,1.80,19.80")))
  assert.ok(lines.some((line) => line.includes('"Shapecrest - Donegal Town","EUR","Cara"') && line.endsWith(",60.00,0.00,0.00,60.00")))
}

// --- Prefill from the instructor's existing pay ----------------------------------------------
assert.deepEqual(suggestPayFromTeacher({ engagementType: "CONTRACTOR", payrollHourlyRate: null, payrollAnnualSalary: null, payRate: { type: "PER_CLASS", rate: 35 } }, "eur"), {
  payType: "PER_CLASS",
  hourlyRateMinor: null,
  perClassRateMinor: 3500,
  annualSalaryMinor: null,
})
assert.equal(suggestPayFromTeacher({ engagementType: "CONTRACTOR", payrollHourlyRate: null, payrollAnnualSalary: null, payRate: { type: "PER_HOUR", rate: 22.5 } }, "gbp")?.hourlyRateMinor, 2250)
assert.equal(suggestPayFromTeacher({ engagementType: "EMPLOYEE", payrollHourlyRate: null, payrollAnnualSalary: 30000, payRate: null }, "eur")?.payType, "SALARY")
assert.equal(suggestPayFromTeacher({ engagementType: "CONTRACTOR", payrollHourlyRate: null, payrollAnnualSalary: null, payRate: { type: "PERCENTAGE", rate: 40 } }, "eur"), null)

console.log("accountancy wages logic: all checks passed")

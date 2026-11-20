import assert from "node:assert/strict"
import { buildFillRateByDayReport, type FillRateSessionRow } from "../../src/lib/reporting/fill-rate-by-day"

function session(iso: string, attended: number, capacity = 10, extra: Partial<FillRateSessionRow> = {}): FillRateSessionRow {
  return { startTime: new Date(iso), capacity, attended, locationTimezone: "Europe/Dublin", ...extra }
}

// This period: Mon 9 Nov and Mon 16 Nov 2026, Wed 11 Nov, and a late Sunday class.
const sessions = [
  session("2026-11-09T09:00:00.000Z", 8), // Mon 80%
  session("2026-11-16T09:00:00.000Z", 6), // Mon 60%
  session("2026-11-11T18:00:00.000Z", 10), // Wed 100%
  // 23:30 UTC on Sunday 15 Nov is still Sunday in Dublin (UTC+0 in November)...
  session("2026-11-15T23:30:00.000Z", 5), // Sun 50%
]
// ...but the same moment is 01:30 on Monday 16 Nov in Athens (UTC+2).
const athens = session("2026-11-15T23:30:00.000Z", 4, 10, { locationTimezone: "Europe/Athens" })

const previous = [
  session("2026-10-12T09:00:00.000Z", 5), // Mon 50%
  session("2026-10-14T09:00:00.000Z", 9), // Wed 90%
]

const report = buildFillRateByDayReport({
  sessions: [...sessions, athens],
  previousSessions: previous,
  reportTimeZone: "Europe/Dublin",
  periodDays: 30,
})

const day = (rows: Array<{ day: string; fill: number; classes: number }>, name: string) =>
  rows.find((row) => row.day === name)

// Each class counts once: Monday = (80 + 60 + 40 Athens) / 3 = 60.
assert.deepEqual(day(report.byDay, "Mon"), { day: "Mon", fill: 60, classes: 3 })
assert.deepEqual(day(report.byDay, "Wed"), { day: "Wed", fill: 100, classes: 1 })
assert.deepEqual(day(report.byDay, "Sun"), { day: "Sun", fill: 50, classes: 1 })
assert.deepEqual(day(report.byDay, "Fri"), { day: "Fri", fill: 0, classes: 0 })
assert.deepEqual(report.byDay.map((row) => row.day), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"])

// The period before, for the comparison line.
assert.deepEqual(day(report.byDayPrevious!, "Mon"), { day: "Mon", fill: 50, classes: 1 })
assert.deepEqual(day(report.byDayPrevious!, "Wed"), { day: "Wed", fill: 90, classes: 1 })
assert.equal(report.previousAverageFill, 70)

// Week by week, weeks starting on Monday.
assert.equal(report.byDayOverTime.unit, "week")
assert.deepEqual(
  report.byDayOverTime.rows.map((row) => [row.start, row.label, row.classes, row.fill]),
  [
    ["2026-11-09", "9 Nov", 3, 77], // Mon 80, Wed 100, Sun 50
    ["2026-11-16", "16 Nov", 2, 50], // Mon 60, Mon 40 (Athens)
  ]
)
assert.deepEqual(day(report.byDayOverTime.rows[0].days, "Wed"), { day: "Wed", fill: 100, classes: 1 })
assert.deepEqual(day(report.byDayOverTime.rows[1].days, "Mon"), { day: "Mon", fill: 50, classes: 2 })

// Long periods go month by month.
const yearly = buildFillRateByDayReport({
  sessions: [session("2026-01-05T09:00:00.000Z", 3), session("2026-02-02T09:00:00.000Z", 7)],
  previousSessions: [],
  reportTimeZone: "Europe/Dublin",
  periodDays: 365,
})
assert.equal(yearly.byDayOverTime.unit, "month")
assert.deepEqual(
  yearly.byDayOverTime.rows.map((row) => [row.start, row.label, row.fill]),
  [
    ["2026-01-01", "Jan 2026", 30],
    ["2026-02-01", "Feb 2026", 70],
  ]
)
// No classes before: nothing to compare with (but it was looked up).
assert.equal(yearly.previousAverageFill, null)
assert.ok(yearly.byDayPrevious!.every((row) => row.classes === 0))

// Not looked up at all: no comparison.
const withoutPrevious = buildFillRateByDayReport({
  sessions,
  previousSessions: null,
  reportTimeZone: "Europe/Dublin",
  periodDays: 7,
})
assert.equal(withoutPrevious.byDayPrevious, null)
assert.equal(withoutPrevious.previousAverageFill, null)

// A class's own time zone wins over its location's, and the report's is the last resort.
const ownZone = buildFillRateByDayReport({
  sessions: [
    session("2026-11-15T23:30:00.000Z", 10, 10, { timezone: "Europe/Athens", locationTimezone: "Europe/Dublin" }),
    session("2026-11-15T23:30:00.000Z", 10, 10, { locationTimezone: null }),
  ],
  previousSessions: null,
  reportTimeZone: "Europe/Athens",
  periodDays: 7,
})
assert.deepEqual(day(ownZone.byDay, "Mon"), { day: "Mon", fill: 100, classes: 2 })

// Over-full classes and empty capacity do not break the numbers.
const odd = buildFillRateByDayReport({
  sessions: [session("2026-11-09T09:00:00.000Z", 12, 10), session("2026-11-09T10:00:00.000Z", 3, 0)],
  previousSessions: null,
  reportTimeZone: "Europe/Dublin",
  periodDays: 7,
})
assert.ok(Number.isFinite(day(odd.byDay, "Mon")!.fill))

console.log("Reporting fill rate by day logic passed")

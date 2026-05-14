import assert from "node:assert/strict"
import {
  getZonedDateFilterRangeUtc,
  getZonedDayRangeUtc,
  getZonedWeekRangeUtc,
  isDateOnly,
} from "../../src/lib/timezone"

function iso(date: Date) {
  return date.toISOString()
}

function run() {
  assert.equal(isDateOnly("2026-05-12"), true)
  assert.equal(isDateOnly("2026-02-31"), false)
  assert.equal(isDateOnly("2026-5-12"), false)

  const dublinSummer = getZonedDayRangeUtc("2026-05-12", "Europe/Dublin")
  assert.equal(iso(dublinSummer.start), "2026-05-11T23:00:00.000Z")
  assert.equal(iso(dublinSummer.end), "2026-05-12T22:59:59.999Z")

  const dublinSpringForward = getZonedDayRangeUtc("2026-03-29", "Europe/Dublin")
  assert.equal(iso(dublinSpringForward.start), "2026-03-29T00:00:00.000Z")
  assert.equal(iso(dublinSpringForward.end), "2026-03-29T22:59:59.999Z")

  const dublinFallBack = getZonedDayRangeUtc("2026-10-25", "Europe/Dublin")
  assert.equal(iso(dublinFallBack.start), "2026-10-24T23:00:00.000Z")
  assert.equal(iso(dublinFallBack.end), "2026-10-25T23:59:59.999Z")

  const losAngelesDay = getZonedDayRangeUtc("2026-05-12", "America/Los_Angeles")
  assert.equal(iso(losAngelesDay.start), "2026-05-12T07:00:00.000Z")
  assert.equal(iso(losAngelesDay.end), "2026-05-13T06:59:59.999Z")

  const dateFilter = getZonedDateFilterRangeUtc({
    startDate: "2026-05-12",
    endDate: "2026-05-12",
    timeZone: "Europe/Dublin",
  })
  assert.equal(iso(dateFilter.gte!), "2026-05-11T23:00:00.000Z")
  assert.equal(iso(dateFilter.lte!), "2026-05-12T22:59:59.999Z")

  const invalidFilter = getZonedDateFilterRangeUtc({
    startDate: "not-a-date",
    endDate: "2026-02-31",
    timeZone: "Europe/Dublin",
  })
  assert.deepEqual(invalidFilter, {})

  const weekRange = getZonedWeekRangeUtc({
    date: "2026-05-12",
    timeZone: "Europe/Dublin",
  })
  assert.equal(weekRange.startDate, "2026-05-10")
  assert.equal(weekRange.endDate, "2026-05-16")
  assert.equal(iso(weekRange.start), "2026-05-09T23:00:00.000Z")
  assert.equal(iso(weekRange.end), "2026-05-16T22:59:59.999Z")

  console.log("Schedule timezone logic passed")
}

run()

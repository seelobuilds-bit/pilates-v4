import assert from "node:assert/strict"
import {
  buildScheduleReturnHref,
  weekOffsetFromDateKey,
  weekStartKeyFromOffset,
} from "../../src/lib/schedule-view-memory"
import { getMondayDateKey, listTargetWeekStarts, planWeekCopy } from "../../src/lib/schedule-week-copy"
import { getDatePartsInTimeZone } from "../../src/lib/timezone"

const DUBLIN = "Europe/Dublin"

function run() {
  // --- Remembering the viewed week -------------------------------------------------
  const monday21Sep = new Date(2026, 8, 21, 10, 0, 0)
  assert.equal(weekStartKeyFromOffset(0, monday21Sep), "2026-09-21")
  assert.equal(weekStartKeyFromOffset(9, monday21Sep), "2026-11-23")
  assert.equal(weekOffsetFromDateKey("2026-11-23", monday21Sep), 9)
  // Any day of the week resolves to that week, including a Sunday.
  assert.equal(weekOffsetFromDateKey("2026-11-29", monday21Sep), 9)
  assert.equal(weekOffsetFromDateKey("2026-09-20", monday21Sep), -1)
  // The clocks go back on 25 Oct 2026; the offset must not drift by a week.
  assert.equal(weekOffsetFromDateKey("2026-10-26", monday21Sep), 5)
  assert.equal(weekOffsetFromDateKey("not-a-date", monday21Sep), null)
  assert.equal(weekOffsetFromDateKey("2026-02-31", monday21Sep), null)

  assert.equal(buildScheduleReturnHref("/studio/schedule", "2026-11-23", monday21Sep), "/studio/schedule?week=2026-11-23")
  assert.equal(buildScheduleReturnHref("/studio/schedule", "2026-09-21", monday21Sep), "/studio/schedule")
  assert.equal(buildScheduleReturnHref("/studio/schedule", null, monday21Sep), "/studio/schedule")

  // --- Copying a week forward ------------------------------------------------------
  assert.equal(getMondayDateKey("2026-11-05"), "2026-11-02")
  assert.deepEqual(
    listTargetWeekStarts({ sourceWeekStart: "2026-11-02", firstTargetDate: "2026-11-09", repeatUntil: "2026-11-29" }),
    ["2026-11-09", "2026-11-16", "2026-11-23"]
  )
  // The source week is never a target, and an end before the start gives nothing.
  assert.deepEqual(
    listTargetWeekStarts({ sourceWeekStart: "2026-11-02", firstTargetDate: "2026-11-02", repeatUntil: "2026-11-10" }),
    ["2026-11-09"]
  )
  assert.deepEqual(
    listTargetWeekStarts({ sourceWeekStart: "2026-11-02", firstTargetDate: "2026-11-16", repeatUntil: "2026-11-10" }),
    []
  )
  assert.equal(
    listTargetWeekStarts({ sourceWeekStart: "2026-11-02", firstTargetDate: "2026-11-09", repeatUntil: "2030-01-01", maxWeeks: 5 }).length,
    5
  )

  // A Wednesday 09:00 class in summer time (UTC+1) copied into winter weeks stays at 09:00 local.
  const source = {
    id: "cls_1",
    classTypeId: "type_1",
    teacherId: "teacher_1",
    locationId: "loc_1",
    capacity: 12,
    startTime: new Date("2026-10-21T08:00:00.000Z"),
    endTime: new Date("2026-10-21T08:50:00.000Z"),
    timeZone: DUBLIN,
    recurringGroupId: null,
  }
  const now = new Date("2026-09-21T09:00:00.000Z")
  const winter = planWeekCopy({
    sourceWeekStart: "2026-10-19",
    targetWeekStarts: ["2026-10-26", "2027-01-04", "2027-03-29"],
    sourceClasses: [source],
    existingClasses: [],
    blockedTimes: [],
    now,
  })
  assert.equal(winter.toCreate.length, 3)
  assert.equal(winter.skipped.length, 0)
  assert.equal(winter.toCreate[0].startTime.toISOString(), "2026-10-28T09:00:00.000Z")
  assert.equal(winter.toCreate[1].startTime.toISOString(), "2027-01-06T09:00:00.000Z")
  // 28 Mar 2027 the clocks go forward again.
  assert.equal(winter.toCreate[2].startTime.toISOString(), "2027-03-31T08:00:00.000Z")
  for (const planned of winter.toCreate) {
    const local = getDatePartsInTimeZone(planned.startTime, DUBLIN)
    assert.equal(local.time, "09:00")
    assert.equal(local.weekdayShort, "Wed")
    assert.equal(planned.endTime.getTime() - planned.startTime.getTime(), 50 * 60000)
  }

  // Slots already taken are skipped, so running the copy twice never doubles up.
  const secondRun = planWeekCopy({
    sourceWeekStart: "2026-10-19",
    targetWeekStarts: ["2026-10-26", "2027-01-04"],
    sourceClasses: [source],
    existingClasses: winter.toCreate.map((cls) => ({
      teacherId: cls.teacherId,
      locationId: cls.locationId,
      startTime: cls.startTime,
      endTime: cls.endTime,
    })),
    blockedTimes: [],
    now,
  })
  assert.equal(secondRun.toCreate.length, 0)
  assert.deepEqual(
    secondRun.skipped.map((item) => item.reason),
    ["teacher_busy", "teacher_busy"]
  )

  // Another teacher in the same room at an overlapping time blocks the slot; a different room does not.
  const roomTaken = planWeekCopy({
    sourceWeekStart: "2026-10-19",
    targetWeekStarts: ["2026-10-26"],
    sourceClasses: [source],
    existingClasses: [
      {
        teacherId: "teacher_2",
        locationId: "loc_1",
        startTime: new Date("2026-10-28T09:30:00.000Z"),
        endTime: new Date("2026-10-28T10:20:00.000Z"),
      },
    ],
    blockedTimes: [],
    now,
  })
  assert.deepEqual(roomTaken.skipped.map((item) => item.reason), ["location_busy"])

  const otherRoom = planWeekCopy({
    sourceWeekStart: "2026-10-19",
    targetWeekStarts: ["2026-10-26"],
    sourceClasses: [source],
    existingClasses: [
      {
        teacherId: "teacher_2",
        locationId: "loc_2",
        startTime: new Date("2026-10-28T09:00:00.000Z"),
        endTime: new Date("2026-10-28T09:50:00.000Z"),
      },
    ],
    blockedTimes: [],
    now,
  })
  assert.equal(otherRoom.toCreate.length, 1)

  // Back-to-back classes do not clash.
  const backToBack = planWeekCopy({
    sourceWeekStart: "2026-10-19",
    targetWeekStarts: ["2026-10-26"],
    sourceClasses: [source],
    existingClasses: [
      {
        teacherId: "teacher_1",
        locationId: "loc_1",
        startTime: new Date("2026-10-28T09:50:00.000Z"),
        endTime: new Date("2026-10-28T10:40:00.000Z"),
      },
    ],
    blockedTimes: [],
    now,
  })
  assert.equal(backToBack.toCreate.length, 1)

  // Teacher time off and past dates are skipped with their own reasons.
  const blocked = planWeekCopy({
    sourceWeekStart: "2026-10-19",
    targetWeekStarts: ["2026-10-26"],
    sourceClasses: [source],
    existingClasses: [],
    blockedTimes: [
      { teacherId: "teacher_1", startTime: new Date("2026-10-28T00:00:00.000Z"), endTime: new Date("2026-10-29T00:00:00.000Z") },
    ],
    now,
  })
  assert.deepEqual(blocked.skipped.map((item) => item.reason), ["teacher_blocked"])

  const past = planWeekCopy({
    sourceWeekStart: "2026-10-19",
    targetWeekStarts: ["2026-10-26"],
    sourceClasses: [source],
    existingClasses: [],
    blockedTimes: [],
    now: new Date("2026-11-30T00:00:00.000Z"),
  })
  assert.deepEqual(past.skipped.map((item) => item.reason), ["in_past"])

  // Two source classes that clash with each other are not both copied.
  const clashingSources = planWeekCopy({
    sourceWeekStart: "2026-10-19",
    targetWeekStarts: ["2026-10-26"],
    sourceClasses: [source, { ...source, id: "cls_2" }],
    existingClasses: [],
    blockedTimes: [],
    now,
  })
  assert.equal(clashingSources.toCreate.length, 1)

  console.log("schedule copy and week memory logic: ok")
}

run()

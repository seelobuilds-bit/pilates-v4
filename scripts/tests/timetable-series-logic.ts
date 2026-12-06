import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  availableCancelScopes,
  describeWeekdays,
  extensionTemplates,
  findTimetableEndings,
  planSeriesExtension,
  planWeeklySeriesLinks,
  relationToViewedClass,
  selectSeriesClassIds,
  seriesKindFor,
  type SeriesCandidateClass,
  type SeriesMemberSummary,
} from "../../src/lib/class-series"
import { timetableFeatures } from "../../src/lib/studio-features/areas/timetable"
import { getDatePartsInTimeZone, zonedDateTimeToUtc } from "../../src/lib/timezone"

const DUBLIN = "Europe/Dublin"
const LONDON = "Europe/London"

function read(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

function localClass(overrides: Partial<SeriesCandidateClass> & { date: string; time?: string; minutes?: number }): SeriesCandidateClass & { capacity: number } {
  const timeZone = overrides.timeZone ?? DUBLIN
  const startTime = zonedDateTimeToUtc({ date: overrides.date, time: overrides.time ?? "07:00", timeZone })
  return {
    id: overrides.id ?? `cls_${overrides.date}`,
    startTime,
    endTime: new Date(startTime.getTime() + (overrides.minutes ?? 50) * 60_000),
    timeZone,
    classTypeId: overrides.classTypeId ?? "type_beginner",
    locationId: overrides.locationId ?? "loc_enniskillen",
    teacherId: overrides.teacherId ?? "teacher_anna",
    recurringGroupId: overrides.recurringGroupId === undefined ? null : overrides.recurringGroupId,
    capacity: 6,
  }
}

function summaries(members: (SeriesCandidateClass & { relation: string })[], now: Date): SeriesMemberSummary[] {
  return members.map((member) => ({
    id: member.id,
    startTime: member.startTime.toISOString(),
    started: member.startTime.getTime() <= now.getTime(),
    relation: member.relation as SeriesMemberSummary["relation"],
  }))
}

function run() {
  const now = new Date("2026-09-25T10:00:00.000Z")

  // --- Which classes belong with the one on screen ---------------------------------
  const viewed = localClass({ id: "tue_13_oct", date: "2026-10-13", recurringGroupId: "series_a" })
  const sameSeriesOtherDay = localClass({ id: "thu", date: "2026-10-15", recurringGroupId: "series_a", teacherId: "teacher_beth" })
  const importedSameSlot = localClass({ id: "imported", date: "2026-10-20" })
  const coverWeek = localClass({ id: "cover", date: "2026-10-27", teacherId: "teacher_beth" })
  const otherTime = localClass({ id: "other_time", date: "2026-10-20", time: "09:30" })
  const otherRoom = localClass({ id: "other_room", date: "2026-10-20", locationId: "loc_donegal" })
  const otherType = localClass({ id: "other_type", date: "2026-10-20", classTypeId: "type_intermediate" })
  assert.equal(relationToViewedClass(viewed, viewed), "this")
  assert.equal(relationToViewedClass(viewed, sameSeriesOtherDay), "series", "a series keeps every class made with it, whatever the day or instructor")
  assert.equal(relationToViewedClass(viewed, importedSameSlot), "weekly")
  assert.equal(relationToViewedClass(viewed, coverWeek), "cover")
  assert.equal(relationToViewedClass(viewed, otherTime), null)
  assert.equal(relationToViewedClass(viewed, otherRoom), null)
  assert.equal(relationToViewedClass(viewed, otherType), null)
  // The clocks go back on 25 Oct 2026: 07:00 in October (06:00 UTC) and November (07:00 UTC) is the same weekly class.
  const afterClockChange = localClass({ id: "after_dst", date: "2026-11-03" })
  assert.equal(afterClockChange.startTime.toISOString(), "2026-11-03T07:00:00.000Z")
  assert.equal(viewed.startTime.toISOString(), "2026-10-13T06:00:00.000Z")
  assert.equal(relationToViewedClass(viewed, afterClockChange), "weekly")
  // Enniskillen classes keep Northern Ireland time.
  const enniskillen = localClass({ id: "ni", date: "2026-10-13", timeZone: LONDON })
  assert.equal(getDatePartsInTimeZone(enniskillen.startTime, LONDON).time, "07:00")

  assert.equal(seriesKindFor({ recurringGroupId: "g", groupSize: 40, weeklyMatches: 0 }), "series")
  assert.equal(seriesKindFor({ recurringGroupId: "g", groupSize: 1, weeklyMatches: 11 }), "weekly", "a Copy week single copy is not a series")
  assert.equal(seriesKindFor({ recurringGroupId: null, groupSize: 0, weeklyMatches: 11 }), "weekly")
  assert.equal(seriesKindFor({ recurringGroupId: null, groupSize: 0, weeklyMatches: 0 }), "single")

  // --- The three cancel choices -------------------------------------------------------
  const pastWeek = localClass({ id: "past", date: "2026-09-22", recurringGroupId: "series_a" })
  const firstUpcoming = localClass({ id: "tue_6_oct", date: "2026-10-06", recurringGroupId: "series_a" })
  const later = [20, 27].map((day) => localClass({ id: `tue_${day}_oct`, date: `2026-10-${day}`, recurringGroupId: "series_a" }))
  const members = [
    { ...pastWeek, relation: "series" },
    { ...firstUpcoming, relation: "series" },
    { ...viewed, relation: "this" },
    ...later.map((cls) => ({ ...cls, relation: "series" })),
    { ...coverWeek, id: "cover_nov", startTime: new Date("2026-11-10T07:00:00.000Z"), relation: "cover" },
  ]
  const list = summaries(members, now)

  // "Only this class" is just the class on screen.
  assert.deepEqual(selectSeriesClassIds({ members: list, viewedId: "tue_13_oct", scope: "this", includeCover: false }), ["tue_13_oct"])
  // "This and all later ones" includes the class on screen. The old "Cancel all future" button said it
  // would leave this class alone but cancelled it anyway; the new choice says what it does.
  assert.deepEqual(
    selectSeriesClassIds({ members: list, viewedId: "tue_13_oct", scope: "following", includeCover: false }),
    ["tue_13_oct", "tue_20_oct", "tue_27_oct"]
  )
  assert.deepEqual(
    selectSeriesClassIds({ members: list, viewedId: "tue_13_oct", scope: "upcoming", includeCover: false }),
    ["tue_6_oct", "tue_13_oct", "tue_20_oct", "tue_27_oct"],
    "classes that have already happened are never cancelled in bulk"
  )
  // Cover weeks only when the owner ticks the box.
  assert.deepEqual(
    selectSeriesClassIds({ members: list, viewedId: "tue_13_oct", scope: "following", includeCover: true }),
    ["tue_13_oct", "tue_20_oct", "tue_27_oct", "cover_nov"]
  )
  assert.deepEqual(availableCancelScopes({ members: list, viewedId: "tue_13_oct", includeCover: false }), ["this", "following", "upcoming"])
  // On the first upcoming class "this and later" and "all upcoming" are the same, so only one is offered.
  assert.deepEqual(availableCancelScopes({ members: list, viewedId: "tue_6_oct", includeCover: false }), ["this", "following"])
  // On the last class there is nothing later, but there are earlier upcoming ones.
  assert.deepEqual(availableCancelScopes({ members: list, viewedId: "tue_27_oct", includeCover: false }), ["this", "upcoming"])
  // A class that already happened can still be cancelled on its own, as today, or the series from now on.
  assert.deepEqual(availableCancelScopes({ members: list, viewedId: "past", includeCover: false }), ["this", "upcoming"])
  assert.deepEqual(selectSeriesClassIds({ members: list, viewedId: "past", scope: "following", includeCover: false }).includes("past"), false)
  // A one-off class only offers itself.
  const oneOff = summaries([{ ...viewed, relation: "this" }], now)
  assert.deepEqual(availableCancelScopes({ members: oneOff, viewedId: "tue_13_oct", includeCover: false }), ["this"])
  // Viewing a cover week: the usual weeks only appear once the box is ticked.
  const fromCover = summaries(
    [
      { ...coverWeek, relation: "this" },
      { ...localClass({ id: "regular_nov", date: "2026-11-03" }), relation: "cover" },
    ],
    now
  )
  assert.deepEqual(availableCancelScopes({ members: fromCover, viewedId: "cover", includeCover: false }), ["this"])
  assert.deepEqual(availableCancelScopes({ members: fromCover, viewedId: "cover", includeCover: true }), ["this", "following"])

  // --- Extending a weekly class ---------------------------------------------------------
  const tuesdays = [6, 13, 20].map((day) => localClass({ id: `t${day}`, date: `2026-10-${String(day).padStart(2, "0")}`, recurringGroupId: "series_a" }))
  const thursdays = [8, 15, 22].map((day) =>
    localClass({ id: `h${day}`, date: `2026-10-${String(day).padStart(2, "0")}`, time: "18:30", recurringGroupId: "series_a", teacherId: "teacher_beth" })
  )
  const templates = extensionTemplates([...tuesdays, ...thursdays])
  assert.equal(templates.length, 2, "one pattern per weekday")
  assert.deepEqual(templates.map((template) => [template.localDate, template.localTime, template.teacherId]), [
    ["2026-10-20", "07:00", "teacher_anna"],
    ["2026-10-22", "18:30", "teacher_beth"],
  ])

  const extension = planSeriesExtension({ templates, untilDate: "2026-11-10", existingClasses: [], blockedTimes: [], now })
  assert.deepEqual(
    extension.toCreate.map((cls) => `${getDatePartsInTimeZone(cls.startTime, DUBLIN).date} ${getDatePartsInTimeZone(cls.startTime, DUBLIN).time}`),
    ["2026-10-27 07:00", "2026-10-29 18:30", "2026-11-03 07:00", "2026-11-05 18:30", "2026-11-10 07:00"],
    "keeps the local time across the clock change and stops at the chosen date"
  )
  assert.equal(extension.toCreate[0].startTime.toISOString(), "2026-10-27T07:00:00.000Z")
  assert.ok(extension.toCreate.every((cls) => cls.endTime.getTime() - cls.startTime.getTime() === 50 * 60_000))
  assert.ok(extension.toCreate.every((cls) => cls.capacity === 6 && cls.locationId === "loc_enniskillen"))

  // Never doubles up: a week that already has a class in that room is skipped, and so are the
  // instructor's other classes and time off.
  const busyRoom = localClass({ id: "existing", date: "2026-10-27", classTypeId: "type_intermediate", teacherId: "teacher_cara" })
  const busyTeacher = localClass({ id: "elsewhere", date: "2026-11-03", locationId: "loc_donegal" })
  const skipped = planSeriesExtension({
    templates: [templates[0]],
    untilDate: "2026-11-17",
    existingClasses: [busyRoom, busyTeacher],
    blockedTimes: [
      {
        teacherId: "teacher_anna",
        startTime: new Date("2026-11-10T00:00:00.000Z"),
        endTime: new Date("2026-11-11T00:00:00.000Z"),
      },
    ],
    now,
  })
  assert.deepEqual(skipped.skipped.map((item) => item.reason), ["location_busy", "teacher_busy", "teacher_blocked"])
  assert.deepEqual(skipped.toCreate.map((cls) => getDatePartsInTimeZone(cls.startTime, DUBLIN).date), ["2026-11-17"])
  // Running the same extension again adds nothing: the new classes now fill those weeks.
  const again = planSeriesExtension({ templates: [templates[0]], untilDate: "2026-11-17", existingClasses: extension.toCreate, blockedTimes: [], now })
  assert.equal(again.toCreate.filter((cls) => getDatePartsInTimeZone(cls.startTime, DUBLIN).date <= "2026-11-10").length, 0)
  // A class that stopped a while ago restarts from next week; the weeks already gone are not created.
  const stopped = planSeriesExtension({
    templates: extensionTemplates([localClass({ id: "older", date: "2026-07-28" }), localClass({ id: "old", date: "2026-08-04" })]),
    untilDate: "2026-10-13",
    existingClasses: [],
    blockedTimes: [],
    now,
  })
  assert.deepEqual(stopped.toCreate.map((cls) => getDatePartsInTimeZone(cls.startTime, DUBLIN).date), ["2026-09-29", "2026-10-06", "2026-10-13"])
  assert.ok(stopped.skipped.every((item) => item.reason === "in_past"))

  // --- Extend follows the usual pattern, not one-off changes ------------------------------
  const weekly = (dates: string[], overrides: Partial<SeriesCandidateClass> & { time?: string } = {}) =>
    dates.map((date) => localClass({ id: `w_${date}_${overrides.time ?? "t"}`, date, recurringGroupId: "series_b", ...overrides }))
  const dateOf = (template: { localDate: string }) => template.localDate
  const plannedDates = (templates: ReturnType<typeof extensionTemplates>, untilDate: string) =>
    planSeriesExtension({ templates, untilDate, existingClasses: [], blockedTimes: [], now }).toCreate.map(
      (cls) => `${getDatePartsInTimeZone(cls.startTime, DUBLIN).date} ${getDatePartsInTimeZone(cls.startTime, DUBLIN).time}`
    )
  const thursdays18 = weekly(["2026-11-05", "2026-11-12", "2026-11-19", "2026-11-26", "2026-12-03", "2026-12-10", "2026-12-17"], { time: "18:30" })

  // A Christmas class moved from Thursday to Wednesday 23 Dec does not add a weekly Wednesday.
  const christmasMove = extensionTemplates([...thursdays18, localClass({ id: "wed_move", date: "2026-12-23", time: "18:30", recurringGroupId: "series_b" })])
  assert.deepEqual(christmasMove.map((template) => [template.localTime, dateOf(template)]), [["18:30", "2026-12-17"]])
  assert.deepEqual(plannedDates(christmasMove, "2027-01-07"), ["2026-12-24 18:30", "2026-12-31 18:30", "2027-01-07 18:30"], "restarts after the series' last class")

  // A cover instructor in the last week does not become the instructor for every new week.
  const coverLast = extensionTemplates([...thursdays18.slice(0, 6), { ...thursdays18[6], teacherId: "teacher_beth" }])
  assert.deepEqual(coverLast.map((template) => template.teacherId), ["teacher_anna"])

  // A one-off change of time, size or room is outvoted by the usual weeks.
  const oneOffs = extensionTemplates([
    ...thursdays18.slice(0, 4),
    { ...thursdays18[4], capacity: 10 },
    { ...thursdays18[5], locationId: "loc_donegal" },
    localClass({ id: "late", date: "2026-12-17", time: "19:30", recurringGroupId: "series_b" }),
  ])
  assert.deepEqual(oneOffs.map((template) => [template.localTime, template.capacity, template.locationId]), [["18:30", 6, "loc_enniskillen"]])

  // A weekday that stopped weeks ago is not refilled, and gaps before the last class stay gaps.
  const tuesdaysTo24Nov = weekly(["2026-10-06", "2026-10-13", "2026-10-20", "2026-10-27", "2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"])
  const thursdaysStopped = weekly(["2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29"], { time: "18:30" })
  assert.deepEqual(extensionTemplates([...tuesdaysTo24Nov, ...thursdaysStopped]).map((template) => template.localTime), ["07:00"])
  const thursdaysWithGap = weekly(["2026-10-29", "2026-11-05", "2026-11-12"], { time: "18:30" })
  assert.deepEqual(
    plannedDates(extensionTemplates([...tuesdaysTo24Nov, ...thursdaysWithGap]), "2026-12-03"),
    ["2026-11-26 18:30", "2026-12-01 07:00", "2026-12-03 18:30"],
    "Thursday 19 Nov (a gap before the last class) is not refilled"
  )

  // A class the studio cancelled (kept in the history with 0 places) is never the pattern.
  const withCancelled = extensionTemplates([
    ...thursdays18,
    { ...localClass({ id: "cancelled", date: "2026-12-24", time: "18:30", recurringGroupId: "series_b" }), capacity: 0, cancelled: true },
  ])
  assert.deepEqual(withCancelled.map((template) => [template.capacity, dateOf(template)]), [[6, "2026-12-17"]])
  // A weekday seen only once in recent weeks gives no pattern at all.
  assert.deepEqual(extensionTemplates([thursdays18[0]]), [])

  // --- "Your timetable runs out soon" -----------------------------------------------------
  const riverflowNow = new Date("2026-10-06T10:00:00.000Z")
  const endingClasses = [
    // A regular Monday 08:00 class whose last week is 26 Oct.
    ...["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"].map((date, index) => ({
      ...localClass({ id: `mon_${index}`, date, time: "08:00", classTypeId: "type_mixed", locationId: "loc_riverflow" }),
      classTypeName: "Mixed Level Reformer",
      locationName: "Riverflow",
    })),
    // The same slot with a different instructor on one week still counts as one weekly class.
    {
      ...localClass({ id: "mon_cover", date: "2026-10-26", time: "09:00", classTypeId: "type_beginner", locationId: "loc_riverflow", teacherId: "teacher_beth" }),
      classTypeName: "Beginner Reformer",
      locationName: "Riverflow",
    },
    ...["2026-10-05", "2026-10-12", "2026-10-19"].map((date, index) => ({
      ...localClass({ id: `mon9_${index}`, date, time: "09:00", classTypeId: "type_beginner", locationId: "loc_riverflow" }),
      classTypeName: "Beginner Reformer",
      locationName: "Riverflow",
    })),
    // A one-off workshop is not a regular class.
    {
      ...localClass({ id: "retreat", date: "2026-10-25", time: "11:00", classTypeId: "type_retreat", locationId: "loc_riverflow" }),
      classTypeName: "Retreat",
      locationName: "Riverflow",
    },
    // The last class on the timetable, on 3 Nov.
    ...["2026-10-13", "2026-10-20", "2026-10-27", "2026-11-03"].map((date, index) => ({
      ...localClass({ id: `tue_${index}`, date, time: "09:00", classTypeId: "type_mixed", locationId: "loc_riverflow" }),
      classTypeName: "Mixed Level Reformer",
      locationName: "Riverflow",
    })),
  ]
  const endings = findTimetableEndings({ classes: endingClasses, now: riverflowNow, warnWeeks: 4 })
  assert.deepEqual(
    endings.weekly.map((item) => `${item.classTypeName} ${item.weekday} ${item.localTime} ${item.lastLocalDate}`),
    ["Mixed Level Reformer 1 08:00 2026-10-26", "Beginner Reformer 1 09:00 2026-10-26", "Mixed Level Reformer 2 09:00 2026-11-03"]
  )
  assert.equal(endings.weekly[1].lastClassId, "mon9_2", "Extend opens on the usual instructor's latest class, not a cover week")
  assert.equal(endings.weekly[1].lastLocalDate, "2026-10-26", "the date shown is still the slot's real last class")
  assert.deepEqual(endings.locations.map((item) => [item.locationName, item.lastLocalDate]), [["Riverflow", "2026-11-03"]])
  // Before the warning window nothing shows (25 Sep, more than 4 weeks before 26 Oct).
  const early = findTimetableEndings({ classes: endingClasses, now: new Date("2026-09-25T09:00:00.000Z"), warnWeeks: 4 })
  assert.equal(early.weekly.length, 0)
  assert.equal(early.locations.length, 0)
  // 6 weeks shows it straight away; 0 turns it off.
  assert.equal(findTimetableEndings({ classes: endingClasses, now: new Date("2026-09-25T09:00:00.000Z"), warnWeeks: 6 }).locations.length, 1)
  assert.deepEqual(findTimetableEndings({ classes: endingClasses, now: riverflowNow, warnWeeks: 0 }), { weekly: [], locations: [] })
  // Once the last class has happened there is nothing left to warn about.
  assert.equal(findTimetableEndings({ classes: endingClasses, now: new Date("2026-11-04T09:00:00.000Z"), warnWeeks: 4 }).locations.length, 0)

  // --- Linking weekly classes into one series -----------------------------------------
  let nextGroup = 0
  const createGroupId = () => `new_${++nextGroup}`
  const tuesdaysFrom = (dates: string[], overrides: Partial<SeriesCandidateClass> = {}) =>
    dates.map((date) => localClass({ id: `${overrides.id ?? "tue"}_${date}`, date, ...overrides }))
  // Twelve imported Tuesdays at 07:00, across the clock change on 25 Oct: one weekly class, one new series.
  const imported = tuesdaysFrom(["2026-10-06", "2026-10-13", "2026-10-20", "2026-10-27", "2026-11-03", "2026-11-10"])
  const importedPlan = planWeeklySeriesLinks({ classes: imported, groupSizes: new Map(), createGroupId })
  assert.equal(importedPlan.slots.length, 1, "07:00 stays the same weekly class after the clocks go back")
  assert.equal(importedPlan.slots[0].newSeries, true)
  assert.equal(importedPlan.links.length, 6)
  assert.ok(importedPlan.links.every((link) => link.toGroupId === "new_1" && link.fromGroupId === null))

  // Tommy's own series in the slot: the unlinked weeks and a Copy week copy (a series of one) join it.
  const tommySeries = tuesdaysFrom(["2027-01-05", "2027-01-12", "2027-01-19"], { id: "tommy", recurringGroupId: "tommy_series" })
  const copyOfOne = localClass({ id: "copy_17_nov", date: "2026-11-17", recurringGroupId: "orphan_copy" })
  const joinPlan = planWeeklySeriesLinks({
    classes: [...imported, copyOfOne, ...tommySeries],
    groupSizes: new Map([["tommy_series", 40], ["orphan_copy", 1]]),
    createGroupId,
  })
  assert.equal(joinPlan.slots[0].newSeries, false)
  assert.equal(joinPlan.slots[0].targetGroupId, "tommy_series")
  assert.equal(joinPlan.links.length, 7, "six unlinked weeks and the copy join; Tommy's classes are not touched")
  assert.ok(joinPlan.links.every((link) => link.toGroupId === "tommy_series"))
  assert.ok(!joinPlan.links.some((link) => link.classId.startsWith("tommy")))
  assert.deepEqual(joinPlan.links.find((link) => link.classId === "copy_17_nov"), {
    classId: "copy_17_nov",
    fromGroupId: "orphan_copy",
    toGroupId: "tommy_series",
    slotKey: joinPlan.slots[0].key,
  })

  // Nothing to do once a slot is one series.
  const settled = planWeeklySeriesLinks({ classes: tommySeries, groupSizes: new Map([["tommy_series", 40]]), createGroupId })
  assert.equal(settled.links.length, 0)
  assert.equal(settled.slots[0].skipped, null)

  // Fewer than three classes is not clearly weekly; two series in one slot is not clear either.
  const pair = planWeeklySeriesLinks({ classes: tuesdaysFrom(["2026-10-06", "2026-10-13"]), groupSizes: new Map(), createGroupId })
  assert.equal(pair.links.length, 0)
  assert.equal(pair.slots[0].skipped, "too_few")
  const twoSeries = planWeeklySeriesLinks({
    classes: [
      ...tuesdaysFrom(["2026-10-06", "2026-10-13"], { id: "a", recurringGroupId: "series_one" }),
      ...tuesdaysFrom(["2026-10-20", "2026-10-27"], { id: "b", recurringGroupId: "series_two" }),
      localClass({ id: "loose", date: "2026-11-03" }),
    ],
    groupSizes: new Map([["series_one", 2], ["series_two", 2]]),
    createGroupId,
  })
  assert.equal(twoSeries.links.length, 0)
  assert.equal(twoSeries.slots[0].skipped, "several_series")

  // Another class type or room at the same time is a different weekly class.
  const mixed = planWeeklySeriesLinks({
    classes: [
      ...tuesdaysFrom(["2026-10-06", "2026-10-13", "2026-10-20"]),
      ...tuesdaysFrom(["2026-10-06", "2026-10-13", "2026-10-20"], { id: "athletic", classTypeId: "type_athletic" }),
      ...tuesdaysFrom(["2026-10-06", "2026-10-13", "2026-10-20"], { id: "donegal", locationId: "loc_donegal", timeZone: DUBLIN }),
    ],
    groupSizes: new Map(),
    createGroupId,
  })
  assert.equal(mixed.slots.length, 3)
  assert.equal(new Set(mixed.links.map((link) => link.toGroupId)).size, 3)

  // A cover week (another instructor) is the same weekly class and is linked with it.
  const withCover = planWeeklySeriesLinks({
    classes: [...tuesdaysFrom(["2026-10-06", "2026-10-13", "2026-10-20"]), localClass({ id: "cover_27", date: "2026-10-27", teacherId: "teacher_beth" })],
    groupSizes: new Map(),
    createGroupId,
  })
  assert.equal(withCover.links.length, 4)

  assert.equal(describeWeekdays([2]), "Tuesdays")
  assert.equal(describeWeekdays([4, 2]), "Tuesdays and Thursdays")
  assert.equal(describeWeekdays([0, 1, 5]), "Mondays, Fridays and Sundays")

  // --- Switches ---------------------------------------------------------------------------
  const ownFirst = timetableFeatures.find((feature) => feature.key === "timetable.instructorOwnClassesFirst")
  const warn = timetableFeatures.find((feature) => feature.key === "timetable.endWarningWeeks")
  assert.ok(ownFirst && ownFirst.default === true && !("planned" in ownFirst && ownFirst.planned))
  assert.ok(warn && warn.default === 4 && !("planned" in warn && warn.planned))

  // --- Wiring ------------------------------------------------------------------------------
  const seriesRoute = read("src/app/api/studio/schedule/[classId]/series/route.ts")
  const extendRoute = read("src/app/api/studio/schedule/[classId]/series/extend/route.ts")
  const endingRoute = read("src/app/api/studio/schedule/ending-soon/route.ts")
  for (const route of [seriesRoute, extendRoute, endingRoute]) {
    assert.match(route, /session\.user\.role !== "OWNER"/, "only owners can cancel, extend or see the timetable warning")
  }
  assert.match(endingRoute, /getStudioFeatureValue\(session\.user\.studioId, "timetable\.endWarningWeeks"\)/)
  const seriesServer = read("src/lib/class-series-server.ts")
  assert.match(seriesServer, /cancelClassSessionsForStudio\(db, \{/, "series cancels use the same cancel, refund and email rules as one class")
  assert.doesNotMatch(seriesServer, /booking\.(update|updateMany|create|delete)/, "extending never touches bookings")
  const teacherSettings = read("src/app/api/teacher/schedule/view-settings/route.ts")
  assert.match(teacherSettings, /isStudioFeatureOn\(teacher\.studioId, "timetable\.instructorOwnClassesFirst"\)/)
  // "Instructors can see the whole studio's schedule": on by default; off limits the list and the class page on the server.
  const wholeSchedule = timetableFeatures.find((feature) => feature.key === "timetable.instructorsSeeWholeSchedule")
  assert.ok(wholeSchedule && wholeSchedule.default === true && !("planned" in wholeSchedule && wholeSchedule.planned))
  assert.match(teacherSettings, /canSeeWholeStudio: await isStudioFeatureOn\(teacher\.studioId, INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE\)/)
  for (const path of ["src/app/api/teacher/schedule/route.ts", "src/app/api/teacher/schedule/[classId]/route.ts"]) {
    assert.match(read(path), /\.\.\.\(canSeeWholeStudio \? \{\} : \{ teacherId \}\)/, `${path} hides other instructors' classes when the switch is off`)
  }
  const ownerSettings = read("src/app/api/studio/settings/route.ts")
  assert.match(ownerSettings, /\[\{ key: INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE, value: nextInstructorsSeeWholeSchedule \}\]/, "the owner changes it on Settings")
  const teacherPage = read("src/app/(dashboard)/teacher/schedule/page.tsx")
  assert.match(teacherPage, /const canSwitchToAllClasses = ownClassesFirst && !ownClassesOnly/, "no All classes button when the studio limits instructors to their own")
  assert.match(teacherPage, /classes\.filter\(\(cls\) => cls\.canManageClass\)/)
  assert.match(teacherPage, /current\.teacherSchedule\.view\.\$\{settings\.teacherId\}/, "the choice is remembered per instructor on the device")
  // The class page is mirrored into the demo: every studio API path it uses needs a demo twin.
  const classPage = read("src/app/(dashboard)/studio/schedule/[classId]/page.tsx")
  assert.match(classPage, /seriesApiPath=\{`\/api\/studio\/schedule\/\$\{classSession\.id\}\/series`\}/)
  assert.match(classPage, /extendApiPath=\{`\/api\/studio\/schedule\/\$\{classSession\.id\}\/series\/extend`\}/)
  assert.match(read("src/app/api/demo/schedule/[classId]/series/route.ts"), /Demo is read-only/)
  assert.match(read("src/app/api/demo/schedule/[classId]/series/extend/route.ts"), /Demo is read-only/)
  assert.doesNotMatch(classPage, /confirm\(`Cancel all/, "no browser pop-up for series cancels")
  assert.match(classPage, /sourceClassId: classSession\.id/, "Make recurring puts the first class into its own series")
  const schedulePage = read("src/app/(dashboard)/studio/schedule/page.tsx")
  assert.doesNotMatch(schedulePage, /if \(!confirm\(confirm(Msg|Message)\)\) return/, "cancelling from the Schedule page uses the in-page box")
  const scheduleRoute = read("src/app/api/studio/schedule/route.ts")
  assert.match(scheduleRoute, /typeof recurring\.sourceClassId === "string"[\s\S]{0,120}days\.includes\(sourceWeekday\) &&\s*sourceLocal\.time === patternTime/, "Make recurring only joins the first class when its own weekday and time are in the pattern")
  assert.match(seriesServer, /pg_advisory_xact_lock\(hashtext\(\$\{`class-series-extend:\$\{studioId\}`\}\)\)[\s\S]{0,200}planExtensionWith\(tx,[\s\S]{0,900}tx\.classSession\.createMany/, "Extend plans and creates under one lock in one transaction")
  assert.match(seriesServer, /pg_advisory_xact_lock\(hashtext\([^\n]*\)\)::text AS "lockAcquired"/, "Prisma cannot read a bare void lock result")
  assert.match(seriesServer, /cancelled: true \}\)/, "a cancelled class on screen is marked so it is never a pattern")
  assert.match(seriesServer, /classes were cancelled, then something went wrong/, "a part-way failure says what already happened")
  assert.match(seriesServer, /_count: \{ select: \{ bookings: true, reviews: true, automationJobs: true, swapRequests: true \} \}/, "the box knows which classes stay in the history")
  // Linking only ever writes the link, and every tool that adds classes links them into their weekly class.
  const linksServer = read("src/lib/class-series-links.ts")
  assert.equal((linksServer.match(/data:/g) ?? []).length, 1, "linking writes one thing")
  assert.match(linksServer, /data: \{ recurringGroupId: batch\.to \}/)
  assert.match(linksServer, /recurringGroupId: batch\.from,\s*startTime: \{ gt: now \},\s*\.\.\.notCancelled/, "a class only moves if its link is unchanged, it is upcoming and not cancelled")
  assert.match(seriesServer, /linkWeeklyClassSlots\(tx, studioId, weeklySlotsOfClasses\(plan\.toCreate\), now\)/, "Extend links the weeks already there")
  const copyWeekRoute = read("src/app/api/studio/schedule/copy-week/route.ts")
  assert.match(copyWeekRoute, /createMany[\s\S]{0,400}linkWeeklyClassSlots\(tx, studioId, weeklySlotsOfClasses\(toCreate\)\)/, "Copy week links copies in the same transaction")
  assert.match(copyWeekRoute, /slotSeries \|\| cls\.recurringGroupId \|\| crypto\.randomUUID\(\)/, "a copy joins the series already running in its slot first")
  assert.match(seriesServer, /inputs\.seriesGroupId \|\|\s*\(await findSeriesInWeeklySlots\(db, studioId, templateSlots, now\)\)/, "an unlinked weekly class extends into the series already in its slot")
  assert.match(scheduleRoute, /findSeriesInWeeklySlots\(db, studioId, createdSlots\)/, "Make recurring joins the series already in the slot")
  assert.match(scheduleRoute, /createMany[\s\S]{0,900}linkWeeklyClassSlots\(tx, studioId, createdSlots\)/)
  const newClassPage = read("src/app/(dashboard)/studio/schedule/new/page.tsx")
  for (const page of [classPage, newClassPage]) {
    assert.match(page, /<RecurringResultNotice/, "skipped weeks are shown")
    assert.match(page, /recurringSkippedWeeks\(data\)/)
  }
  assert.match(classPage, /if \(skipped\.length === 0\) \{\s*setTimeout/, "the page only moves on by itself when nothing was skipped")
  const linkScript = read("scripts/link-weekly-class-series.ts")
  assert.match(linkScript, /SET TRANSACTION READ ONLY/, "the dry run cannot write")
  assert.match(linkScript, /--apply needs --expect/)
  assert.match(linkScript, /row\.recurringGroupId !== link\.fromGroupId/, "apply stops if a class changed since the dry run")

  const cancelBox = read("src/components/schedule/class-cancel-dialog.tsx")
  assert.doesNotMatch(cancelBox, /Nothing was changed|simply be removed/, "never promise nothing changed or that classes are simply removed")

  console.log("timetable series logic: ok")
}

run()

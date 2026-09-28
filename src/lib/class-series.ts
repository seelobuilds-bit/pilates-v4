import { diffDateKeysInDays, shiftDateKey } from "@/lib/schedule-week-copy"
import { getDatePartsInTimeZone, zonedDateTimeToUtc } from "@/lib/timezone"

// "This weekly class": the classes that belong with one class on the timetable.
// A class made with "Make recurring" shares a recurringGroupId with its series.
// Classes imported from LegitFit (and copies from older tools) have no link, so
// they are matched by their weekly slot: same weekday, same local start time,
// class type and room. The same slot with another instructor is a cover week,
// only included when the owner asks for it. Pure functions, used by the API
// routes and by the cancel box in the browser so both pick the same classes.

export type SeriesRelation = "this" | "series" | "weekly" | "cover"
export type SeriesKind = "series" | "weekly" | "single"
export type SeriesCancelScope = "this" | "following" | "upcoming"

export interface SeriesCandidateClass {
  id: string
  startTime: Date
  endTime: Date
  timeZone: string
  classTypeId: string
  locationId: string
  teacherId: string
  recurringGroupId: string | null
}

export interface WeeklySlot {
  weekday: number
  localDate: string
  localTime: string
}

export interface SeriesMemberSummary {
  id: string
  startTime: string
  started: boolean
  relation: SeriesRelation
}

export const SERIES_EXTEND_MAX_DAYS = 731
export const SERIES_CANCEL_CHUNK_SIZE = 50

export function weekdayOfDateKey(dateKey: string) {
  return new Date(`${dateKey}T12:00:00.000Z`).getUTCDay()
}

export function weeklySlotOf(cls: { startTime: Date; timeZone: string }): WeeklySlot {
  const local = getDatePartsInTimeZone(cls.startTime, cls.timeZone)
  return { weekday: weekdayOfDateKey(local.date), localDate: local.date, localTime: local.time }
}

export function relationToViewedClass(
  viewed: SeriesCandidateClass,
  candidate: SeriesCandidateClass
): SeriesRelation | null {
  if (candidate.id === viewed.id) return "this"
  if (viewed.recurringGroupId && candidate.recurringGroupId === viewed.recurringGroupId) return "series"
  if (candidate.classTypeId !== viewed.classTypeId || candidate.locationId !== viewed.locationId) return null
  const viewedSlot = weeklySlotOf(viewed)
  const candidateSlot = weeklySlotOf(candidate)
  if (viewedSlot.weekday !== candidateSlot.weekday || viewedSlot.localTime !== candidateSlot.localTime) return null
  return candidate.teacherId === viewed.teacherId ? "weekly" : "cover"
}

export function seriesKindFor(input: { recurringGroupId: string | null; groupSize: number; weeklyMatches: number }): SeriesKind {
  if (input.recurringGroupId && input.groupSize > 1) return "series"
  return input.weeklyMatches > 0 ? "weekly" : "single"
}

/**
 * The classes one cancel choice covers. "following" starts at the viewed class,
 * "upcoming" at now. Classes that have already started are never included, apart
 * from the viewed class itself under "this" (the single cancel works as before).
 */
export function selectSeriesClassIds(input: {
  members: readonly SeriesMemberSummary[]
  viewedId: string
  scope: SeriesCancelScope
  includeCover: boolean
}) {
  const viewed = input.members.find((member) => member.id === input.viewedId)
  if (!viewed) return []
  if (input.scope === "this") return [viewed.id]
  const viewedStart = new Date(viewed.startTime).getTime()
  return input.members
    .filter((member) => !member.started)
    .filter((member) => member.relation !== "cover" || input.includeCover)
    .filter((member) => input.scope === "upcoming" || new Date(member.startTime).getTime() >= viewedStart)
    .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
    .map((member) => member.id)
}

/** Which of the three choices make sense for this class, so the box never shows two identical ones. */
export function availableCancelScopes(input: { members: readonly SeriesMemberSummary[]; viewedId: string; includeCover: boolean }) {
  const scopes: SeriesCancelScope[] = ["this"]
  const viewed = input.members.find((member) => member.id === input.viewedId)
  if (!viewed) return scopes
  const following = selectSeriesClassIds({ ...input, scope: "following" })
  const upcoming = selectSeriesClassIds({ ...input, scope: "upcoming" })
  const followingIsMore = !viewed.started && following.some((id) => id !== viewed.id)
  if (followingIsMore) scopes.push("following")
  const upcomingDiffers = upcoming.length > 0 && (!followingIsMore || upcoming.length !== following.length)
  if (upcomingDiffers && !(upcoming.length === 1 && upcoming[0] === viewed.id)) scopes.push("upcoming")
  return scopes
}

// ---------- Extending a weekly class ----------

export type SeriesExtendSkipReason = "teacher_busy" | "location_busy" | "teacher_blocked" | "in_past"

export interface SeriesExtendTemplate {
  classTypeId: string
  teacherId: string
  locationId: string
  capacity: number
  timeZone: string
  localDate: string
  localTime: string
  durationMs: number
}

export interface SeriesOccupiedSlot {
  teacherId: string
  locationId: string
  startTime: Date
  endTime: Date
}

export interface SeriesPlannedClass {
  classTypeId: string
  teacherId: string
  locationId: string
  capacity: number
  timeZone: string
  startTime: Date
  endTime: Date
}

function overlaps(a: { startTime: Date; endTime: Date }, b: { startTime: Date; endTime: Date }) {
  return a.startTime < b.endTime && b.startTime < a.endTime
}

// The usual pattern is read from the last few weeks only, and a weekday must have
// happened at least twice in them, so one-off changes are not copied forward.
export const EXTEND_PATTERN_LOOKBACK_WEEKS = 8
export const EXTEND_PATTERN_MIN_MATCHES = 2
// A weekday whose last class is more than this before the series' last class has stopped.
const EXTEND_PATTERN_STILL_RUNNING_DAYS = 13

export type SeriesPatternSource = SeriesCandidateClass & { capacity: number; cancelled?: boolean }

/**
 * The usual weekly pattern of a series: for each weekday still running at the end,
 * the most common time, instructor, room, class, size and length over recent
 * weeks that were not cancelled. A moved Christmas class, a cover week or a
 * one-off change of time or size is outvoted by the normal weeks, and a weekday
 * that happened only once (or stopped) is left out. Every weekday restarts after
 * the series' last class, so gaps earlier on are never refilled. Keeps the local
 * clock time, so 07:00 stays 07:00 across the clock change.
 */
export function extensionTemplates(members: readonly SeriesPatternSource[]): SeriesExtendTemplate[] {
  const usable = members.filter((member) => !member.cancelled)
  if (usable.length === 0) return []
  const last = usable.reduce((latest, member) => (member.startTime > latest.startTime ? member : latest))
  const lastDate = weeklySlotOf(last).localDate
  const windowStart = shiftDateKey(lastDate, -7 * EXTEND_PATTERN_LOOKBACK_WEEKS)

  const byWeekday = new Map<number, { member: SeriesPatternSource; slot: WeeklySlot }[]>()
  for (const member of usable) {
    const slot = weeklySlotOf(member)
    if (slot.localDate < windowStart || slot.localDate > lastDate) continue
    const list = byWeekday.get(slot.weekday) ?? []
    list.push({ member, slot })
    byWeekday.set(slot.weekday, list)
  }

  const templates: SeriesExtendTemplate[] = []
  for (const [weekday, occurrences] of byWeekday) {
    if (occurrences.length < EXTEND_PATTERN_MIN_MATCHES) continue
    const latestOnDay = occurrences.reduce((latest, item) => (item.slot.localDate > latest ? item.slot.localDate : latest), "")
    if (diffDateKeysInDays(lastDate, latestOnDay) > EXTEND_PATTERN_STILL_RUNNING_DAYS) continue

    const tally = new Map<string, { count: number; latest: { member: SeriesPatternSource; slot: WeeklySlot } }>()
    for (const item of occurrences) {
      const key = [
        item.slot.localTime,
        item.member.teacherId,
        item.member.locationId,
        item.member.classTypeId,
        item.member.capacity,
        item.member.endTime.getTime() - item.member.startTime.getTime(),
        item.member.timeZone,
      ].join("|")
      const entry = tally.get(key)
      if (!entry) tally.set(key, { count: 1, latest: item })
      else {
        entry.count += 1
        if (item.member.startTime > entry.latest.member.startTime) entry.latest = item
      }
    }
    const usual = [...tally.values()].sort(
      (a, b) => b.count - a.count || b.latest.member.startTime.getTime() - a.latest.member.startTime.getTime()
    )[0]
    if (!usual || usual.count < EXTEND_PATTERN_MIN_MATCHES) continue

    const { member, slot } = usual.latest
    // The same weekday in the week of the series' last class; the plan adds 7 days to it.
    const anchorDate = shiftDateKey(lastDate, -((weekdayOfDateKey(lastDate) - weekday + 7) % 7))
    templates.push({
      classTypeId: member.classTypeId,
      teacherId: member.teacherId,
      locationId: member.locationId,
      capacity: member.capacity,
      timeZone: member.timeZone,
      localDate: anchorDate,
      localTime: slot.localTime,
      durationMs: member.endTime.getTime() - member.startTime.getTime(),
    })
  }

  return templates.sort((a, b) => a.localDate.localeCompare(b.localDate) || a.localTime.localeCompare(b.localTime))
}

export function planSeriesExtension(input: {
  templates: readonly SeriesExtendTemplate[]
  untilDate: string
  existingClasses: readonly SeriesOccupiedSlot[]
  blockedTimes: readonly { teacherId: string; startTime: Date; endTime: Date }[]
  now?: Date
}) {
  const now = input.now ?? new Date()
  const occupied: SeriesOccupiedSlot[] = [...input.existingClasses]
  const toCreate: SeriesPlannedClass[] = []
  const skipped: { startTime: Date; reason: SeriesExtendSkipReason }[] = []

  for (const template of input.templates) {
    let dateKey = shiftDateKey(template.localDate, 7)
    while (diffDateKeysInDays(input.untilDate, dateKey) >= 0) {
      const startTime = zonedDateTimeToUtc({ date: dateKey, time: template.localTime, timeZone: template.timeZone })
      const endTime = new Date(startTime.getTime() + template.durationMs)
      const candidate = { teacherId: template.teacherId, locationId: template.locationId, startTime, endTime }
      let reason: SeriesExtendSkipReason | null = null
      if (startTime <= now) {
        reason = "in_past"
      } else if (input.blockedTimes.some((blocked) => blocked.teacherId === template.teacherId && overlaps(blocked, candidate))) {
        reason = "teacher_blocked"
      } else {
        const clash = occupied.find(
          (slot) => (slot.teacherId === template.teacherId || slot.locationId === template.locationId) && overlaps(slot, candidate)
        )
        if (clash) reason = clash.teacherId === template.teacherId ? "teacher_busy" : "location_busy"
      }
      if (reason) {
        skipped.push({ startTime, reason })
      } else {
        occupied.push(candidate)
        toCreate.push({
          classTypeId: template.classTypeId,
          teacherId: template.teacherId,
          locationId: template.locationId,
          capacity: template.capacity,
          timeZone: template.timeZone,
          startTime,
          endTime,
        })
      }
      dateKey = shiftDateKey(dateKey, 7)
    }
  }

  toCreate.sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  skipped.sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  return { toCreate, skipped }
}

// ---------- "Your timetable runs out soon" ----------

export interface TimetableClassForEnding {
  id: string
  startTime: Date
  timeZone: string
  teacherId: string
  classTypeId: string
  classTypeName: string
  locationId: string
  locationName: string
}

export interface EndingWeeklyClass {
  lastClassId: string
  classTypeName: string
  locationName: string
  weekday: number
  localTime: string
  lastStartTime: string
  lastLocalDate: string
}

export interface TimetableEnding {
  locationId: string
  locationName: string
  lastStartTime: string
  lastLocalDate: string
}

// A weekly class counts as regular once it has run (or is booked in) at least this many times.
export const REGULAR_WEEKLY_CLASS_MIN_CLASSES = 3

function usualTeacherClass(entry: {
  last: TimetableClassForEnding
  teacherCounts: Map<string, number>
  latestByTeacher: Map<string, TimetableClassForEnding>
}) {
  let usualTeacherId = entry.last.teacherId
  let usualCount = entry.teacherCounts.get(usualTeacherId) ?? 0
  for (const [teacherId, count] of entry.teacherCounts) {
    if (count > usualCount) {
      usualTeacherId = teacherId
      usualCount = count
    }
  }
  return entry.latestByTeacher.get(usualTeacherId) ?? entry.last
}

/**
 * Regular weekly classes whose last class is within the warning window, and
 * locations whose whole timetable ends within it. Weekly classes are matched on
 * weekday, local time, class type and room (not instructor), so a cover week or
 * a change of instructor does not look like the class stopping.
 */
export function findTimetableEndings(input: {
  classes: readonly TimetableClassForEnding[]
  now: Date
  warnWeeks: number
}): { weekly: EndingWeeklyClass[]; locations: TimetableEnding[] } {
  if (input.warnWeeks <= 0) return { weekly: [], locations: [] }
  const horizon = input.now.getTime() + input.warnWeeks * 7 * 24 * 60 * 60 * 1000
  const inWindow = (time: Date) => time.getTime() > input.now.getTime() && time.getTime() <= horizon

  const bySlot = new Map<
    string,
    {
      count: number
      last: TimetableClassForEnding
      slot: WeeklySlot
      teacherCounts: Map<string, number>
      latestByTeacher: Map<string, TimetableClassForEnding>
    }
  >()
  const lastByLocation = new Map<string, TimetableClassForEnding>()
  for (const cls of input.classes) {
    const slot = weeklySlotOf(cls)
    const key = [slot.weekday, slot.localTime, cls.classTypeId, cls.locationId].join("|")
    let entry = bySlot.get(key)
    if (!entry) {
      entry = { count: 0, last: cls, slot, teacherCounts: new Map(), latestByTeacher: new Map() }
      bySlot.set(key, entry)
    }
    entry.count += 1
    if (cls.startTime > entry.last.startTime) {
      entry.last = cls
      entry.slot = slot
    }
    entry.teacherCounts.set(cls.teacherId, (entry.teacherCounts.get(cls.teacherId) ?? 0) + 1)
    const latestForTeacher = entry.latestByTeacher.get(cls.teacherId)
    if (!latestForTeacher || cls.startTime > latestForTeacher.startTime) entry.latestByTeacher.set(cls.teacherId, cls)
    const lastForLocation = lastByLocation.get(cls.locationId)
    if (!lastForLocation || cls.startTime > lastForLocation.startTime) lastByLocation.set(cls.locationId, cls)
  }

  const weekly = [...bySlot.values()]
    .filter((entry) => entry.count >= REGULAR_WEEKLY_CLASS_MIN_CLASSES && inWindow(entry.last.startTime))
    .sort((a, b) => a.last.startTime.getTime() - b.last.startTime.getTime() || a.slot.localTime.localeCompare(b.slot.localTime))
    .map((entry) => ({
      // Extend opens on the latest class with the usual instructor, so a cover week is never the pattern.
      lastClassId: usualTeacherClass(entry).id,
      classTypeName: entry.last.classTypeName,
      locationName: entry.last.locationName,
      weekday: entry.slot.weekday,
      localTime: entry.slot.localTime,
      lastStartTime: entry.last.startTime.toISOString(),
      lastLocalDate: entry.slot.localDate,
    }))

  const locations = [...lastByLocation.values()]
    .filter((cls) => inWindow(cls.startTime))
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
    .map((cls) => ({
      locationId: cls.locationId,
      locationName: cls.locationName,
      lastStartTime: cls.startTime.toISOString(),
      lastLocalDate: weeklySlotOf(cls).localDate,
    }))

  return { weekly, locations }
}

// ---------- Linking weekly classes into one series ----------

export interface SeriesLinkCandidate {
  id: string
  startTime: Date
  timeZone: string
  classTypeId: string
  locationId: string
  recurringGroupId: string | null
}

export interface WeeklySlotRef {
  weekday: number
  localTime: string
  classTypeId: string
  locationId: string
}

export interface WeeklySlotLinkPlan extends WeeklySlotRef {
  key: string
  classCount: number
  targetGroupId: string | null
  newSeries: boolean
  linkIds: string[]
  skipped: "too_few" | "several_series" | null
}

export interface WeeklyClassLink {
  classId: string
  fromGroupId: string | null
  toGroupId: string
  slotKey: string
}

// A series needs at least two classes. A group of one (a Copy week copy of an unlinked
// class) is not a series yet, so it can be folded into the weekly class it belongs to.
export const ESTABLISHED_SERIES_MIN_CLASSES = 2

export function weeklySlotKey(slot: WeeklySlotRef) {
  return [slot.weekday, slot.localTime, slot.classTypeId, slot.locationId].join("|")
}

export function weeklySlotRefOf(cls: { startTime: Date; timeZone: string; classTypeId: string; locationId: string }): WeeklySlotRef {
  const slot = weeklySlotOf(cls)
  return { weekday: slot.weekday, localTime: slot.localTime, classTypeId: cls.classTypeId, locationId: cls.locationId }
}

/**
 * Which classes to link so each clearly weekly class is one series. A weekly class is
 * the same weekday, local start time, class and room (the instructor can differ, so a
 * cover week stays part of it), with at least REGULAR_WEEKLY_CLASS_MIN_CLASSES classes.
 * Its classes join the one series already in the slot, or a new one when there is none.
 * A slot holding two or more real series is left alone, and so is a class already in a
 * real series. Only the link is planned: nothing else about a class ever changes.
 * `classes` should be the upcoming, not cancelled classes; `groupSizes` counts every
 * not-cancelled class in each group, past ones included.
 */
export function planWeeklySeriesLinks(input: {
  classes: readonly SeriesLinkCandidate[]
  groupSizes: ReadonlyMap<string, number>
  createGroupId: () => string
  minClasses?: number
}) {
  const minClasses = input.minClasses ?? REGULAR_WEEKLY_CLASS_MIN_CLASSES
  const isEstablished = (groupId: string | null): groupId is string =>
    Boolean(groupId) && (input.groupSizes.get(groupId as string) ?? 0) >= ESTABLISHED_SERIES_MIN_CLASSES

  const bySlot = new Map<string, { ref: WeeklySlotRef; classes: SeriesLinkCandidate[] }>()
  for (const cls of input.classes) {
    const ref = weeklySlotRefOf(cls)
    const key = weeklySlotKey(ref)
    const entry = bySlot.get(key) ?? { ref, classes: [] }
    entry.classes.push(cls)
    bySlot.set(key, entry)
  }

  const slots: WeeklySlotLinkPlan[] = []
  const links: WeeklyClassLink[] = []
  const ordered = [...bySlot.entries()].sort(
    ([, a], [, b]) =>
      a.ref.locationId.localeCompare(b.ref.locationId) ||
      ((a.ref.weekday + 6) % 7) - ((b.ref.weekday + 6) % 7) ||
      a.ref.localTime.localeCompare(b.ref.localTime) ||
      a.ref.classTypeId.localeCompare(b.ref.classTypeId)
  )
  for (const [key, { ref, classes }] of ordered) {
    classes.sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
    const established = [...new Set(classes.map((cls) => cls.recurringGroupId).filter(isEstablished))]
    const loose = classes.filter((cls) => !isEstablished(cls.recurringGroupId))
    const plan: WeeklySlotLinkPlan = {
      ...ref,
      key,
      classCount: classes.length,
      targetGroupId: established.length === 1 ? established[0] : null,
      newSeries: false,
      linkIds: [],
      skipped: null,
    }
    if (classes.length < minClasses) plan.skipped = "too_few"
    else if (established.length > 1) plan.skipped = "several_series"
    if (plan.skipped || loose.length === 0) {
      slots.push(plan)
      continue
    }
    if (!plan.targetGroupId) {
      plan.targetGroupId = input.createGroupId()
      plan.newSeries = true
    }
    for (const cls of loose) {
      plan.linkIds.push(cls.id)
      links.push({ classId: cls.id, fromGroupId: cls.recurringGroupId, toGroupId: plan.targetGroupId, slotKey: key })
    }
    slots.push(plan)
  }
  return { slots, links }
}

// ---------- Words ----------

const WEEKDAY_PLURALS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]

export function describeWeekdays(weekdays: readonly number[]) {
  const names = [...new Set(weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => WEEKDAY_PLURALS[day])
  if (names.length <= 1) return names[0] ?? ""
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
}

export function weekdayPlural(weekday: number) {
  return WEEKDAY_PLURALS[weekday] ?? ""
}

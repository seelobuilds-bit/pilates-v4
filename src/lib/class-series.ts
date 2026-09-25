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

/**
 * The latest class on each weekday is the pattern for the weeks after it. Keeps
 * the local clock time, so 07:00 stays 07:00 across the clock change.
 */
export function extensionTemplates(
  members: readonly (SeriesCandidateClass & { capacity: number })[]
): SeriesExtendTemplate[] {
  const latestByWeekday = new Map<number, SeriesCandidateClass & { capacity: number }>()
  for (const member of members) {
    const weekday = weeklySlotOf(member).weekday
    const current = latestByWeekday.get(weekday)
    if (!current || member.startTime > current.startTime) latestByWeekday.set(weekday, member)
  }
  return [...latestByWeekday.values()]
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
    .map((member) => {
      const slot = weeklySlotOf(member)
      return {
        classTypeId: member.classTypeId,
        teacherId: member.teacherId,
        locationId: member.locationId,
        capacity: member.capacity,
        timeZone: member.timeZone,
        localDate: slot.localDate,
        localTime: slot.localTime,
        durationMs: member.endTime.getTime() - member.startTime.getTime(),
      }
    })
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

  const bySlot = new Map<string, { count: number; last: TimetableClassForEnding; slot: WeeklySlot }>()
  const lastByLocation = new Map<string, TimetableClassForEnding>()
  for (const cls of input.classes) {
    const slot = weeklySlotOf(cls)
    const key = [slot.weekday, slot.localTime, cls.classTypeId, cls.locationId].join("|")
    const entry = bySlot.get(key)
    if (!entry) {
      bySlot.set(key, { count: 1, last: cls, slot })
    } else {
      entry.count += 1
      if (cls.startTime > entry.last.startTime) {
        entry.last = cls
        entry.slot = slot
      }
    }
    const lastForLocation = lastByLocation.get(cls.locationId)
    if (!lastForLocation || cls.startTime > lastForLocation.startTime) lastByLocation.set(cls.locationId, cls)
  }

  const weekly = [...bySlot.values()]
    .filter((entry) => entry.count >= REGULAR_WEEKLY_CLASS_MIN_CLASSES && inWindow(entry.last.startTime))
    .sort((a, b) => a.last.startTime.getTime() - b.last.startTime.getTime() || a.slot.localTime.localeCompare(b.slot.localTime))
    .map((entry) => ({
      lastClassId: entry.last.id,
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

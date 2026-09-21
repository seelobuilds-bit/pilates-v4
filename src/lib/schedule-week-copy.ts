import { getDatePartsInTimeZone, isDateOnly, zonedDateTimeToUtc } from "@/lib/timezone"

// Plans "copy this week into later weeks" without touching the database, so the
// same rules drive the preview and the real copy. A class keeps its local clock
// time in its own timezone, which keeps 09:00 at 09:00 across daylight saving.

export const WEEK_COPY_MAX_WEEKS = 60

export type WeekCopySkipReason = "teacher_busy" | "location_busy" | "teacher_blocked" | "in_past"

export interface WeekCopySourceClass {
  id: string
  classTypeId: string
  teacherId: string
  locationId: string
  capacity: number
  startTime: Date
  endTime: Date
  timeZone: string
  recurringGroupId: string | null
}

export interface WeekCopyOccupiedSlot {
  teacherId: string
  locationId: string
  startTime: Date
  endTime: Date
}

export interface WeekCopyBlockedTime {
  teacherId: string
  startTime: Date
  endTime: Date
}

export interface WeekCopyPlannedClass {
  sourceClassId: string
  classTypeId: string
  teacherId: string
  locationId: string
  capacity: number
  startTime: Date
  endTime: Date
  timeZone: string
}

export interface WeekCopySkippedClass {
  sourceClassId: string
  startTime: Date
  reason: WeekCopySkipReason
}

function parseDateOnlyUtc(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  return Date.UTC(year, month - 1, day, 12, 0, 0, 0)
}

export function shiftDateKey(value: string, days: number) {
  const shifted = new Date(parseDateOnlyUtc(value))
  shifted.setUTCDate(shifted.getUTCDate() + days)
  return shifted.toISOString().slice(0, 10)
}

export function diffDateKeysInDays(later: string, earlier: string) {
  return Math.round((parseDateOnlyUtc(later) - parseDateOnlyUtc(earlier)) / (24 * 60 * 60 * 1000))
}

export function getMondayDateKey(value: string) {
  const dayOfWeek = new Date(parseDateOnlyUtc(value)).getUTCDay()
  return shiftDateKey(value, -((dayOfWeek + 6) % 7))
}

export function listTargetWeekStarts(params: {
  sourceWeekStart: string
  firstTargetDate: string
  repeatUntil: string
  maxWeeks?: number
}) {
  const { sourceWeekStart, firstTargetDate, repeatUntil, maxWeeks = WEEK_COPY_MAX_WEEKS } = params
  if (!isDateOnly(sourceWeekStart) || !isDateOnly(firstTargetDate) || !isDateOnly(repeatUntil)) return []

  const sourceMonday = getMondayDateKey(sourceWeekStart)
  const lastMonday = getMondayDateKey(repeatUntil)
  const weekStarts: string[] = []
  let current = getMondayDateKey(firstTargetDate)

  while (current <= lastMonday && weekStarts.length < maxWeeks) {
    if (current !== sourceMonday) weekStarts.push(current)
    current = shiftDateKey(current, 7)
  }

  return weekStarts
}

function overlaps(a: { startTime: Date; endTime: Date }, b: { startTime: Date; endTime: Date }) {
  return a.startTime < b.endTime && b.startTime < a.endTime
}

export function planWeekCopy(params: {
  sourceWeekStart: string
  targetWeekStarts: string[]
  sourceClasses: WeekCopySourceClass[]
  existingClasses: WeekCopyOccupiedSlot[]
  blockedTimes: WeekCopyBlockedTime[]
  now?: Date
}) {
  const { targetWeekStarts, sourceClasses, blockedTimes, now = new Date() } = params
  const sourceMonday = getMondayDateKey(params.sourceWeekStart)
  const occupied: WeekCopyOccupiedSlot[] = [...params.existingClasses]
  const toCreate: WeekCopyPlannedClass[] = []
  const skipped: WeekCopySkippedClass[] = []

  const orderedSources = [...sourceClasses].sort((a, b) => a.startTime.getTime() - b.startTime.getTime())

  for (const weekStart of targetWeekStarts) {
    for (const source of orderedSources) {
      const local = getDatePartsInTimeZone(source.startTime, source.timeZone)
      const dayIndex = diffDateKeysInDays(local.date, sourceMonday)
      if (dayIndex < 0 || dayIndex > 6) continue

      const startTime = zonedDateTimeToUtc({
        date: shiftDateKey(weekStart, dayIndex),
        time: local.time,
        timeZone: source.timeZone,
      })
      const endTime = new Date(startTime.getTime() + (source.endTime.getTime() - source.startTime.getTime()))
      const candidate = { teacherId: source.teacherId, locationId: source.locationId, startTime, endTime }

      let reason: WeekCopySkipReason | null = null
      if (startTime <= now) {
        reason = "in_past"
      } else if (blockedTimes.some((blocked) => blocked.teacherId === source.teacherId && overlaps(blocked, candidate))) {
        reason = "teacher_blocked"
      } else {
        const clash = occupied.find(
          (slot) =>
            (slot.teacherId === source.teacherId || slot.locationId === source.locationId) && overlaps(slot, candidate)
        )
        if (clash) reason = clash.teacherId === source.teacherId ? "teacher_busy" : "location_busy"
      }

      if (reason) {
        skipped.push({ sourceClassId: source.id, startTime, reason })
        continue
      }

      occupied.push(candidate)
      toCreate.push({
        sourceClassId: source.id,
        classTypeId: source.classTypeId,
        teacherId: source.teacherId,
        locationId: source.locationId,
        capacity: source.capacity,
        startTime,
        endTime,
        timeZone: source.timeZone,
      })
    }
  }

  return { toCreate, skipped }
}

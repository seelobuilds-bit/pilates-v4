// Keeps the owner's place on the schedule while they set classes: the week they
// were looking at (so saving a class returns there, not to today) and a copied
// class they can paste onto other days.

export const SCHEDULE_WEEK_PARAM = "week"
const SCHEDULE_WEEK_STORAGE_KEY = "current.schedule.viewedWeek"
const SCHEDULE_CLIPBOARD_STORAGE_KEY = "current.schedule.copiedClass"
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const MS_PER_DAY = 24 * 60 * 60 * 1000

export interface CopiedScheduleClass {
  sourceClassId: string
  classTypeId: string
  classTypeName: string
  teacherId: string
  teacherName: string
  locationId: string
  locationName: string
  capacity: number
  time: string
  durationMinutes: number
  timeZone: string
}

function pad(value: number) {
  return value.toString().padStart(2, "0")
}

export function toDateKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function parseDateKey(value: string | null | undefined) {
  if (!value || !DATE_KEY_PATTERN.test(value)) return null
  const [year, month, day] = value.split("-").map(Number)
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

export function getMondayOf(date: Date) {
  const monday = new Date(date)
  monday.setHours(0, 0, 0, 0)
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  return monday
}

export function weekStartKeyFromOffset(offset: number, today: Date = new Date()) {
  const monday = getMondayOf(today)
  monday.setDate(monday.getDate() + offset * 7)
  return toDateKey(monday)
}

// Accepts any day of the target week. Rounds so a daylight-saving hour between
// the two Mondays never shifts the answer by a week.
export function weekOffsetFromDateKey(value: string | null | undefined, today: Date = new Date()) {
  const date = parseDateKey(value)
  if (!date) return null
  const diffMs = getMondayOf(date).getTime() - getMondayOf(today).getTime()
  return Math.round(diffMs / MS_PER_DAY / 7)
}

function getSessionStorage() {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage
  } catch {
    return null
  }
}

export function rememberScheduleWeek(weekStartKey: string | null) {
  const storage = getSessionStorage()
  if (!storage) return
  try {
    if (weekStartKey && DATE_KEY_PATTERN.test(weekStartKey)) {
      storage.setItem(SCHEDULE_WEEK_STORAGE_KEY, weekStartKey)
    } else {
      storage.removeItem(SCHEDULE_WEEK_STORAGE_KEY)
    }
  } catch {
    // Private windows can refuse storage; the schedule then simply opens on today.
  }
}

export function readRememberedScheduleWeek() {
  const storage = getSessionStorage()
  if (!storage) return null
  try {
    const value = storage.getItem(SCHEDULE_WEEK_STORAGE_KEY)
    return parseDateKey(value) ? value : null
  } catch {
    return null
  }
}

export function buildScheduleReturnHref(basePath: string, weekStartKey: string | null, today: Date = new Date()) {
  const offset = weekOffsetFromDateKey(weekStartKey, today)
  if (!weekStartKey || offset === null || offset === 0) return basePath
  return `${basePath}?${SCHEDULE_WEEK_PARAM}=${weekStartKey}`
}

export function getScheduleReturnHref(basePath: string = "/studio/schedule") {
  return buildScheduleReturnHref(basePath, readRememberedScheduleWeek())
}

function isCopiedScheduleClass(value: unknown): value is CopiedScheduleClass {
  if (!value || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.sourceClassId === "string" &&
    typeof candidate.classTypeId === "string" &&
    typeof candidate.teacherId === "string" &&
    typeof candidate.locationId === "string" &&
    typeof candidate.capacity === "number" &&
    typeof candidate.time === "string" &&
    /^\d{2}:\d{2}$/.test(candidate.time) &&
    typeof candidate.durationMinutes === "number" &&
    candidate.durationMinutes > 0 &&
    typeof candidate.timeZone === "string"
  )
}

export function readCopiedScheduleClass() {
  const storage = getSessionStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(SCHEDULE_CLIPBOARD_STORAGE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isCopiedScheduleClass(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function storeCopiedScheduleClass(copied: CopiedScheduleClass | null) {
  const storage = getSessionStorage()
  if (!storage) return
  try {
    if (copied) {
      storage.setItem(SCHEDULE_CLIPBOARD_STORAGE_KEY, JSON.stringify(copied))
    } else {
      storage.removeItem(SCHEDULE_CLIPBOARD_STORAGE_KEY)
    }
  } catch {
    // Copy still works for this page view without storage.
  }
}

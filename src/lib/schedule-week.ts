// The studio schedule's week: Monday to Sunday, each class on its own day in its location's time.
// Shared by the Schedule page and the schedule on an instructor's profile.

import { formatLocalDate } from "./date-locale"
import { resolveClassSessionTimeZone } from "./timezone"

/** The seven dates (Monday first) of the week `offset` weeks from this one, at midnight. */
export function getScheduleWeekDates(offset = 0) {
  const today = new Date()
  const daysSinceMonday = (today.getDay() + 6) % 7
  const startOfWeek = new Date(today)
  startOfWeek.setDate(today.getDate() - daysSinceMonday + offset * 7)
  startOfWeek.setHours(0, 0, 0, 0)

  const dates: Date[] = []
  for (let i = 0; i < 7; i++) {
    const date = new Date(startOfWeek)
    date.setDate(startOfWeek.getDate() + i)
    dates.push(date)
  }
  return dates
}

/** 0 for Monday … 6 for Sunday, from Date.getDay(). */
export function mondayFirstDayIndex(day: number) {
  return (day + 6) % 7
}

const WEEKDAY_TO_INDEX: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }

type WeekClass = { startTime: string; timezone?: string | null; location?: { timezone?: string | null } | null }

/** Which day of the week (Monday = 0) a class falls on, in its own location's time. */
export function classWeekdayIndex(cls: WeekClass) {
  const weekday = formatLocalDate(new Date(cls.startTime), {
    timeZone: resolveClassSessionTimeZone({ classSessionTimeZone: cls.timezone, locationTimeZone: cls.location?.timezone }),
    weekday: "short",
  })
  return WEEKDAY_TO_INDEX[weekday] ?? mondayFirstDayIndex(new Date(cls.startTime).getDay())
}

/** Classes grouped Monday (0) to Sunday (6), earliest first within each day. */
export function groupClassesByWeekday<T extends WeekClass>(classes: T[]) {
  const byDay: Record<number, T[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }
  for (const cls of classes) byDay[classWeekdayIndex(cls)].push(cls)
  for (const day of Object.keys(byDay)) {
    byDay[Number(day)].sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
  }
  return byDay
}

/** Time off grouped Monday (0) to Sunday (6), by the day it starts. */
export function groupTimeOffByWeekday<T extends { startTime: string }>(items: T[]) {
  const byDay: Record<number, T[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }
  for (const item of items) byDay[mondayFirstDayIndex(new Date(item.startTime).getDay())].push(item)
  return byDay
}

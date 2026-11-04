import type { HolidayBalance, StaffTimeKind, TeacherPaySource, WagePersonMonth, WageProfile } from "./wages"
import type { WageCostRow } from "./wages-costs"

// The shapes the Wages API sends to the Wages tab.

export type StaffTeacherOption = TeacherPaySource & { id: string; name: string; isActive: boolean }

export type StaffListView = {
  profiles: Array<WageProfile & { teacherName: string | null }>
  teachers: StaffTeacherOption[]
  /** Today in the studio's time zone, YYYY-MM-DD. */
  today: string
}

export type WageEntryView = { id: string; profileId: string; personName: string; date: string; kind: StaffTimeKind; hours: number; note: string | null }

export type WageClassView = { profileId: string; date: string; time: string; hours: number; name: string | null }

export type WagesMonthView = {
  month: string
  timeZone: string
  /** Today in the studio's time zone, YYYY-MM-DD. */
  today: string
  people: WagePersonMonth[]
  balances: HolidayBalance[]
  costs: WageCostRow[]
  entries: WageEntryView[]
  /** The classes counted for each person this month, from the timetable. */
  classes: WageClassView[]
}

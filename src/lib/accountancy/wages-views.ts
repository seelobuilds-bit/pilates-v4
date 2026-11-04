import type { HolidayBalance, StaffTimeKind, TeacherPaySource, WagePersonMonth, WageProfile } from "./wages"
import type { WageCostRow } from "./wages-costs"

// The shapes the Wages API sends to the Wages tab.

export type StaffTeacherOption = TeacherPaySource & { id: string; name: string; isActive: boolean }

export type StaffListView = {
  profiles: Array<WageProfile & { teacherName: string | null }>
  teachers: StaffTeacherOption[]
}

export type WageEntryView = { id: string; profileId: string; personName: string; date: string; kind: StaffTimeKind; hours: number; note: string | null }

export type WagesMonthView = {
  month: string
  timeZone: string
  people: WagePersonMonth[]
  balances: HolidayBalance[]
  costs: WageCostRow[]
  entries: WageEntryView[]
}

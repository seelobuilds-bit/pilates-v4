import { normalizeCurrencyCode } from "../currency-minor-units"
import { parseDateOnly, parseMoneyInput } from "./money"
import { STAFF_PAY_TYPES, STAFF_TIME_KINDS, type StaffPayType, type StaffTimeKind } from "./wages"

// Checks what an owner typed on the Wages tab before it is saved. No database here; the API
// routes check that the instructor and the business belong to the studio.

export type WageProfileData = {
  displayName: string
  role: string | null
  teacherId: string | null
  currency: string
  payType: StaffPayType
  hourlyRateMinor: number | null
  perClassRateMinor: number | null
  annualSalaryMinor: number | null
  holidayAccrualPercent: number
  employerCostPercent: number
  countClassesAsHours: boolean
  startDate: Date | null
  endDate: Date | null
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string }

function text(value: unknown, max: number) {
  if (typeof value !== "string") return null
  const cleaned = value.replace(/\s+/g, " ").trim()
  return cleaned.length > 0 ? cleaned.slice(0, max) : null
}

function optionalMoney(value: unknown, currency: string, max: number, label: string): Result<number | null> {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) return { ok: true, data: null }
  const minor = parseMoneyInput(value, currency)
  if (minor === null || minor < 0 || minor > max) return { ok: false, error: `${label} doesn't look right.` }
  return { ok: true, data: minor === 0 ? null : minor }
}

function percent(value: unknown, fallback: number, label: string): Result<number> {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) return { ok: true, data: fallback }
  const number = typeof value === "number" ? value : Number(String(value).replace("%", "").replace(",", ".").trim())
  if (!Number.isFinite(number) || number < 0 || number > 100) return { ok: false, error: `${label} must be between 0 and 100.` }
  return { ok: true, data: Math.round(number * 100) / 100 }
}

function optionalDate(value: unknown, label: string): Result<Date | null> {
  if (value === null || value === undefined || value === "") return { ok: true, data: null }
  const date = parseDateOnly(value)
  return date ? { ok: true, data: date } : { ok: false, error: `${label} isn't a real date.` }
}

export function parseWageProfileInput(body: Record<string, unknown>, options: { currencies: readonly string[]; defaultAccrual: (currency: string) => number }): Result<WageProfileData> {
  const displayName = text(body.displayName, 120)
  if (!displayName) return { ok: false, error: "Add the person's name." }
  const currency = normalizeCurrencyCode(typeof body.currency === "string" ? body.currency : "")
  if (!options.currencies.includes(currency)) return { ok: false, error: "Pick which business pays them." }
  const payType = STAFF_PAY_TYPES.find((type) => type === body.payType)
  if (!payType) return { ok: false, error: "Pick how they are paid." }

  const hourly = optionalMoney(body.hourlyRate, currency, 100_000, "The hourly rate")
  if (!hourly.ok) return hourly
  const perClass = optionalMoney(body.perClassRate, currency, 100_000, "The per-class rate")
  if (!perClass.ok) return perClass
  const salary = optionalMoney(body.annualSalary, currency, 100_000_000, "The yearly salary")
  if (!salary.ok) return salary
  if (payType === "HOURLY" && !hourly.data) return { ok: false, error: "Add their hourly rate." }
  if (payType === "PER_CLASS" && !perClass.data) return { ok: false, error: "Add how much they get per class." }
  if (payType === "SALARY" && !salary.data) return { ok: false, error: "Add their yearly salary." }

  const accrual = percent(body.holidayAccrualPercent, options.defaultAccrual(currency), "Holiday pay builds up")
  if (!accrual.ok) return accrual
  const employer = percent(body.employerCostPercent, 0, "Employer costs on top")
  if (!employer.ok) return employer
  const startDate = optionalDate(body.startDate, "The start date")
  if (!startDate.ok) return startDate
  const endDate = optionalDate(body.endDate, "The end date")
  if (!endDate.ok) return endDate
  if (startDate.data && endDate.data && endDate.data < startDate.data) return { ok: false, error: "The end date is before the start date." }
  // Without a start date a salary would be counted in every month before they were added.
  if (payType === "SALARY" && !startDate.data) return { ok: false, error: "Add the date their salary started." }

  const teacherId = typeof body.teacherId === "string" && body.teacherId.trim() ? body.teacherId.trim() : null
  return {
    ok: true,
    data: {
      displayName,
      role: text(body.role, 80),
      teacherId,
      currency,
      payType,
      hourlyRateMinor: hourly.data,
      perClassRateMinor: payType === "PER_CLASS" ? perClass.data : null,
      annualSalaryMinor: payType === "SALARY" ? salary.data : null,
      holidayAccrualPercent: accrual.data,
      employerCostPercent: employer.data,
      countClassesAsHours: teacherId ? body.countClassesAsHours !== false : false,
      startDate: startDate.data,
      endDate: endDate.data,
    },
  }
}

export type TimeEntryData = { profileId: string; dates: Date[]; kind: StaffTimeKind; hours: number; note: string | null }

function isWeekend(date: Date) {
  const day = date.getUTCDay()
  return day === 0 || day === 6
}

/**
 * One entry, or the same entry on several days in a row (a week's holiday). `days` counts the
 * days added; with `skipWeekends` Saturdays and Sundays are stepped over (and not counted).
 * `single: true` (editing one entry) takes one date only.
 */
export function parseTimeEntryInput(body: Record<string, unknown>, options: { single?: boolean } = {}): Result<TimeEntryData> {
  const profileId = typeof body.profileId === "string" ? body.profileId.trim() : ""
  if (!profileId) return { ok: false, error: "Pick the person." }
  const kind = STAFF_TIME_KINDS.find((value) => value === body.kind)
  if (!kind) return { ok: false, error: "Pick what to add." }
  const start = parseDateOnly(body.date)
  if (!start) return { ok: false, error: "Pick a date." }
  const blank = body.hours === "" || body.hours === undefined || body.hours === null
  const rawHours = blank ? (kind === "SICK" ? 0 : NaN) : Number(String(body.hours).replace(",", ".").trim())
  if (blank && kind !== "SICK") return { ok: false, error: "Add how many hours." }
  if (!Number.isFinite(rawHours) || rawHours < 0 || rawHours > 24) return { ok: false, error: "Hours must be between 0 and 24 a day." }
  if (kind !== "SICK" && rawHours === 0) return { ok: false, error: "Add how many hours." }

  const days = options.single || body.days === undefined || body.days === "" ? 1 : Number(body.days)
  if (!Number.isInteger(days) || days < 1 || days > 31) return { ok: false, error: "Days in a row must be between 1 and 31." }
  const skipWeekends = !options.single && body.skipWeekends === true
  if (skipWeekends && days === 1 && isWeekend(start)) return { ok: false, error: "That date is a Saturday or Sunday. Untick 'Skip weekends' to add it." }
  const dates: Date[] = []
  for (let cursor = start; dates.length < days; cursor = new Date(cursor.getTime() + 86_400_000)) {
    if (skipWeekends && isWeekend(cursor)) continue
    dates.push(cursor)
  }
  return { ok: true, data: { profileId, dates, kind, hours: Math.round(rawHours * 100) / 100, note: text(body.note, 300) } }
}

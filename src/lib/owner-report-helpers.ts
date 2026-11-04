import { getCurrencyMinorUnitMultiplier, normalizeCurrencyCode } from "./currency-minor-units"
import { OWNER_REPORT_DEFAULT_DAYS, OWNER_REPORT_MAX_DAYS } from "./owner-report-presets"
import { resolveReportRange } from "./reporting/date-range"

// Shared by the Refer a friend report and the Affiliate report: the date range an owner picks and
// the CSV files they download. Pure (no database), so the logic test can load it.

export { OWNER_REPORT_DEFAULT_DAYS, OWNER_REPORT_MAX_DAYS, OWNER_REPORT_PRESETS } from "./owner-report-presets"

export type OwnerReportRange = {
  /** Inclusive start (midnight in the studio's time zone). */
  start: Date
  /** Exclusive end (midnight after the last day). */
  end: Date
  days: number
  /** YYYY-MM-DD of the first and last day, for the date pickers and file names. */
  firstDay: string
  lastDay: string
}

function dayInZone(date: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

/**
 * ?days=30|90|365 or ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD, in the studio's time zone.
 * Default: the last 90 days. A custom range longer than a year is refused.
 */
export function resolveOwnerReportRange(
  searchParams: URLSearchParams,
  options: { timeZone?: string | null; now?: Date } = {}
): { ok: true; range: OwnerReportRange } | { ok: false; error: string } {
  const startDate = searchParams.get("startDate")
  const endDate = searchParams.get("endDate")
  if ((startDate && !endDate) || (!startDate && endDate)) return { ok: false, error: "Pick both a start and an end date." }
  if (startDate && endDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return { ok: false, error: "Those dates could not be read." }
    }
    if (startDate > endDate) return { ok: false, error: "The start date is after the end date." }
  }
  const resolved = resolveReportRange(
    { days: searchParams.get("days"), startDate, endDate },
    { defaultDays: OWNER_REPORT_DEFAULT_DAYS, maxDays: OWNER_REPORT_MAX_DAYS, now: options.now, timeZone: options.timeZone }
  )
  if (resolved.days > OWNER_REPORT_MAX_DAYS) return { ok: false, error: "Pick a period of a year or less." }
  const timeZone = options.timeZone || "UTC"
  return {
    ok: true,
    range: {
      start: resolved.startDate,
      end: resolved.reportEndDate,
      days: resolved.days,
      firstDay: startDate || dayInZone(resolved.startDate, timeZone),
      lastDay: endDate || dayInZone(new Date(resolved.reportEndDate.getTime() - 1), timeZone),
    },
  }
}

/** Money kept per currency, in minor units (cents). */
export type MoneyByCurrency = Record<string, number>

export function addMoney(target: MoneyByCurrency, currency: string | null | undefined, minor: number) {
  if (!Number.isFinite(minor) || minor === 0) return target
  const code = normalizeCurrencyCode(currency)
  target[code] = (target[code] || 0) + Math.round(minor)
  return target
}

/** Currencies that appear anywhere, the studio's own first. */
export function moneyCurrencies(studioCurrency: string, values: readonly MoneyByCurrency[]) {
  const studio = normalizeCurrencyCode(studioCurrency)
  const others = new Set<string>()
  for (const value of values) for (const [code, minor] of Object.entries(value)) if (minor !== 0 && code !== studio) others.add(code)
  return [studio, ...[...others].sort()]
}

/** 1234 cents → "12.34" (no currency sign, so a spreadsheet can add it up). */
export function minorToDecimal(minor: number, currency: string) {
  const multiplier = getCurrencyMinorUnitMultiplier(currency)
  return multiplier === 1 ? String(Math.round(minor)) : (Math.round(minor) / multiplier).toFixed(2)
}

export type CsvCell = string | number | null | undefined | { amount: number; currency: string }

function csvText(value: string) {
  // Spreadsheet programs run cells that start with = + - @ as formulas.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) || safe !== value ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** A CSV file: text is quoted when needed and made safe; numbers and money stay plain numbers. */
export function toCsv(header: readonly string[], rows: ReadonlyArray<readonly CsvCell[]>) {
  const line = (cells: readonly CsvCell[]) =>
    cells
      .map((cell) => {
        if (cell === null || cell === undefined) return ""
        if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : ""
        if (typeof cell === "object") return minorToDecimal(cell.amount, cell.currency)
        return csvText(cell)
      })
      .join(",")
  return `${[line(header), ...rows.map(line)].join("\r\n")}\r\n`
}

/** "2026-11-04" for CSV date columns, in the studio's time zone. */
export function csvDay(value: Date | string | null | undefined, timeZone: string) {
  if (!value) return ""
  const date = typeof value === "string" ? new Date(value) : value
  return Number.isNaN(date.getTime()) ? "" : dayInZone(date, timeZone)
}

/** part as a percent of whole (one decimal place), or null when whole is 0. */
export function percent(part: number, whole: number) {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null
}

// Which way round dates are written: day first ("29 Nov 2026") for Ireland and the UK,
// month first ("Nov 29, 2026") only for studios in the US. Browser-safe, no imports.
//
// The studio's country decides, never the viewer's browser: an Irish studio owner whose
// laptop is set to US English still sees Irish dates. Where only the studio's time zone is
// known, it stands in for the country (US zones -> month first).

export type DateLocale = "en-GB" | "en-US"

const DEFAULT_DATE_LOCALE: DateLocale = "en-GB"

let viewerDateLocale: DateLocale | null = null

function isUsTimeZone(value: string) {
  return /^(America\/|US\/|Pacific\/Honolulu$)/.test(value)
}

/** Locale for a studio country code ("IE", "UK", "US") or an IANA time zone. */
export function dateLocaleFor(countryOrTimeZone?: string | null): DateLocale {
  const value = typeof countryOrTimeZone === "string" ? countryOrTimeZone.trim() : ""
  // "UTC" is used to show a plain calendar day; it says nothing about the country.
  if (!value || /^(UTC|GMT|Etc\/)/i.test(value)) return viewerDateLocale ?? DEFAULT_DATE_LOCALE
  if (value.toUpperCase() === "US" || isUsTimeZone(value)) return "en-US"
  return "en-GB"
}

/**
 * Remembers the signed-in studio's country in the browser, so dates on pages that do not
 * load the studio's details still follow it. Set once by the dashboard layout.
 */
export function setViewerDateLocale(countryOrTimeZone?: string | null) {
  const value = typeof countryOrTimeZone === "string" ? countryOrTimeZone.trim() : ""
  viewerDateLocale = value ? (value.toUpperCase() === "US" || isUsTimeZone(value) ? "en-US" : "en-GB") : null
}

type DateInput = Date | string | number | null | undefined

function toDate(value: Date | string | number) {
  return value instanceof Date ? value : new Date(value)
}

const DATE_PARTS = new Set(["weekday", "era", "year", "month", "day"])
const TIME_PARTS = new Set(["hour", "minute", "second", "fractionalSecond", "dayPeriod"])
const FIELD_KEYS = ["weekday", "era", "year", "month", "day", "hour", "minute", "second", "fractionalSecondDigits", "dateStyle", "timeStyle"]

function hasField(options: Intl.DateTimeFormatOptions | undefined) {
  return Boolean(options) && FIELD_KEYS.some((key) => (options as Record<string, unknown>)[key] !== undefined)
}

/**
 * Writes the date from its pieces with our own fixed gaps, so the server and every browser
 * give exactly the same text (their date libraries differ: "Mon 30 Nov" vs "Mon, 30 Nov",
 * ", 6:15 am" vs " at 6:15 AM", "Sept" vs "Sep", odd spaces before am/pm). A page that
 * shows different text on the server and in the browser throws a React error.
 */
export function formatDateParts(value: Date, locale: DateLocale, options: Intl.DateTimeFormatOptions) {
  if (Number.isNaN(value.getTime())) return ""
  const parts = new Intl.DateTimeFormat(locale, options).formatToParts(value)
  const twelveHour = parts.some((part) => part.type === "dayPeriod")
  let text = ""
  let previous: string | null = null
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (part.type === "literal") continue
    const gap = parts[index - 1]?.type === "literal" ? parts[index - 1].value : ""
    if (previous !== null) {
      if (part.type === "dayPeriod") {
        text += locale === "en-US" ? " " : ""
      } else if (DATE_PARTS.has(previous) && TIME_PARTS.has(part.type)) {
        text += ", "
      } else if (previous === "weekday") {
        text += locale === "en-US" ? ", " : " "
      } else {
        // "/", ":", ".", "-" stay; any run of spaces or commas becomes one fixed gap.
        const cleaned = gap.replace(/[\s\u00a0\u202f]+/g, " ")
        text += /,/.test(cleaned) ? ", " : cleaned.trim() ? cleaned.trim() : " "
      }
    }
    let piece = part.value
    if (part.type === "month") piece = piece.replace(/^Sept$/, "Sep").replace(/^Sept\./, "Sep")
    if (part.type === "hour" && twelveHour) piece = String(Number(piece))
    if (part.type === "dayPeriod") {
      piece = piece.replace(/\./g, "").replace(/\s/g, "")
      piece = locale === "en-US" ? piece.toUpperCase() : piece.toLowerCase()
    }
    text += piece
    previous = part.type
  }
  return text
}

/**
 * Same as date.toLocaleDateString(options), written the studio's way round and the same on
 * the server and in the browser. No date gives "". `place` (a country or time zone)
 * overrides the choice when the options' time zone is only "UTC".
 */
export function formatLocalDate(value: DateInput, options?: Intl.DateTimeFormatOptions, place?: string | null) {
  if (value === null || value === undefined) return ""
  const resolved = hasField(options) ? options! : { ...options, year: "numeric" as const, month: "numeric" as const, day: "numeric" as const }
  return formatDateParts(toDate(value), dateLocaleFor(place ?? options?.timeZone), resolved)
}

/**
 * Same as date.toLocaleString(options), written the studio's way round. Times stay on the
 * 12-hour clock ("6:30pm") unless the options say otherwise.
 */
export function formatLocalDateTime(value: DateInput, options?: Intl.DateTimeFormatOptions, place?: string | null) {
  if (value === null || value === undefined) return ""
  const keepsOwnClock = options && ("hour12" in options || "hourCycle" in options)
  const withClock = keepsOwnClock ? options! : { hour12: true, ...options }
  const resolved = hasField(options)
    ? withClock
    : { ...withClock, year: "numeric" as const, month: "numeric" as const, day: "numeric" as const, hour: "numeric" as const, minute: "2-digit" as const, second: "2-digit" as const }
  return formatDateParts(toDate(value), dateLocaleFor(place ?? options?.timeZone), resolved)
}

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

/** Same as date.toLocaleDateString(options), written the studio's way round. No date gives "". */
export function formatLocalDate(value: DateInput, options?: Intl.DateTimeFormatOptions) {
  if (value === null || value === undefined) return ""
  return toDate(value).toLocaleDateString(dateLocaleFor(options?.timeZone), options)
}

/**
 * Same as date.toLocaleString(options), written the studio's way round. Times stay on the
 * 12-hour clock ("6:30 pm") as before, unless the options say otherwise.
 */
export function formatLocalDateTime(value: DateInput, options?: Intl.DateTimeFormatOptions) {
  if (value === null || value === undefined) return ""
  const keepsOwnClock = options && ("hour12" in options || "hourCycle" in options)
  return toDate(value).toLocaleString(dateLocaleFor(options?.timeZone), keepsOwnClock ? options : { hour12: true, ...options })
}

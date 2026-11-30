import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { dateLocaleFor, formatDateParts, formatLocalDate, formatLocalDateTime, setViewerDateLocale } from "../../src/lib/date-locale"
import { formatDateInTimeZone, formatDateTimeInTimeZone } from "../../src/lib/timezone"

const root = path.join(__dirname, "../..")
const at = new Date("2026-11-29T18:30:00.000Z")

// Country and time zone decide which way round, never the browser.
assert.equal(dateLocaleFor("IE"), "en-GB")
assert.equal(dateLocaleFor("UK"), "en-GB")
assert.equal(dateLocaleFor("US"), "en-US")
assert.equal(dateLocaleFor("Europe/Dublin"), "en-GB")
assert.equal(dateLocaleFor("Europe/London"), "en-GB")
assert.equal(dateLocaleFor("America/New_York"), "en-US")
assert.equal(dateLocaleFor(null), "en-GB")
assert.equal(dateLocaleFor("UTC"), "en-GB")

// Ireland and the UK: day first.
assert.equal(formatLocalDate(at, { timeZone: "Europe/Dublin", weekday: "long", month: "long", day: "numeric" }), "Sunday 29 November")
assert.equal(formatLocalDate(at, { timeZone: "Europe/Dublin", month: "short", day: "numeric", year: "numeric" }), "29 Nov 2026")
assert.equal(formatLocalDate(at, { timeZone: "Europe/Dublin" }), "29/11/2026")
assert.equal(formatDateInTimeZone(at, "Europe/Dublin", { weekday: "short", month: "short", day: "numeric" }), "Sun 29 Nov")
// Times keep the 12-hour clock they had before.
assert.equal(
  formatDateTimeInTimeZone(at, "Europe/Dublin", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
  "29 Nov, 6:30pm"
)
assert.equal(formatLocalDateTime(at, { timeZone: "Europe/Dublin", hour12: false, hour: "2-digit", minute: "2-digit" }), "18:30")

// US studios keep month first.
assert.equal(formatDateInTimeZone(at, "America/New_York", { weekday: "long", month: "long", day: "numeric" }), "Sunday, November 29")
assert.equal(formatLocalDate(at, { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" }), "Nov 29, 2026")

// Pages without the studio's details follow the studio the dashboard set.
setViewerDateLocale("US")
assert.equal(formatLocalDate(at, { timeZone: "UTC", month: "short", day: "numeric" }), "Nov 29")
setViewerDateLocale("IE")
assert.equal(formatLocalDate(at, { timeZone: "UTC", month: "short", day: "numeric" }), "29 Nov")
setViewerDateLocale(null)

// No date gives no text (not "undefined").
assert.equal(formatLocalDate(null), "")
assert.equal(formatLocalDateTime(undefined), "")

// Same text on the server and in every browser, whatever their date library writes.
// Feed formatToParts the pieces each one gives and check one result comes out.
type Part = { type: string; value: string }
const RealFormat = Intl.DateTimeFormat
function withFakeParts(parts: Part[], run: () => void) {
  const Fake = function () {
    return { formatToParts: () => parts }
  } as unknown as typeof Intl.DateTimeFormat
  ;(Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = Fake
  try {
    run()
  } finally {
    ;(Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = RealFormat
  }
}
const lit = (value: string): Part => ({ type: "literal", value })
const variants: Array<{ parts: Part[]; expected: string }> = [
  // Server: "Mon 30 Nov"; browser: "Mon, 30 Nov"
  { parts: [{ type: "weekday", value: "Mon" }, lit(" "), { type: "day", value: "30" }, lit(" "), { type: "month", value: "Nov" }], expected: "Mon 30 Nov" },
  { parts: [{ type: "weekday", value: "Mon" }, lit(", "), { type: "day", value: "30" }, lit(" "), { type: "month", value: "Nov" }], expected: "Mon 30 Nov" },
  // ", 6:15 am" / " at 6:15 AM" / narrow no-break space / no-break space / "06"
  ...[
    [lit(", "), lit(" ")],
    [lit(" at "), lit("\u202f")],
    [lit(", "), lit("\u00a0")],
  ].flatMap(([joiner, beforePeriod]) =>
    ["am", "AM", "a.m."].map((period) => ({
      parts: [
        { type: "weekday", value: "Mon" }, lit(", "), { type: "day", value: "30" }, lit(" "), { type: "month", value: "Nov" },
        joiner, { type: "hour", value: "06" }, lit(":"), { type: "minute", value: "15" }, beforePeriod, { type: "dayPeriod", value: period },
      ],
      expected: "Mon 30 Nov, 6:15am",
    }))
  ),
  // "Sept" vs "Sep"
  { parts: [{ type: "day", value: "7" }, lit(" "), { type: "month", value: "Sept" }, lit(" "), { type: "year", value: "2026" }], expected: "7 Sep 2026" },
  { parts: [{ type: "day", value: "7" }, lit(" "), { type: "month", value: "Sep" }, lit(" "), { type: "year", value: "2026" }], expected: "7 Sep 2026" },
  // Long weekday with a year: "Thursday, 1 October 2026" in one, "Thursday 1 October 2026" in another
  { parts: [{ type: "weekday", value: "Thursday" }, lit(", "), { type: "day", value: "1" }, lit(" "), { type: "month", value: "October" }, lit(" "), { type: "year", value: "2026" }], expected: "Thursday 1 October 2026" },
]
for (const { parts, expected } of variants) {
  withFakeParts(parts, () => assert.equal(formatDateParts(at, "en-GB", { timeZone: "Europe/Dublin" }), expected, JSON.stringify(parts)))
}
// Numbers-only dates and the 24-hour clock keep their own marks.
assert.equal(formatLocalDateTime(at, { timeZone: "Europe/Dublin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }), "29/11/2026, 18:30")
assert.equal(formatLocalDateTime(at, { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), "Nov 29, 1:30 PM")
assert.equal(formatLocalDate(new Date("bad")), "")
// "UTC" days still follow the studio when it is passed in.
assert.equal(formatLocalDate(at, { timeZone: "UTC", month: "short", day: "numeric" }, "America/Chicago"), "Nov 29")

// The dashboard tells the browser the studio's country.
const layout = readFileSync(path.join(root, "src/app/(dashboard)/layout.tsx"), "utf8")
assert.match(layout, /<StudioDateLocale country=\{studioShellContext\?\.studioCountry\} \/>/)

console.log("date-locale-logic: ok")

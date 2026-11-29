import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { dateLocaleFor, formatLocalDate, formatLocalDateTime, setViewerDateLocale } from "../../src/lib/date-locale"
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
  "29 Nov, 6:30 pm"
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

// The dashboard tells the browser the studio's country.
const layout = readFileSync(path.join(root, "src/app/(dashboard)/layout.tsx"), "utf8")
assert.match(layout, /<StudioDateLocale country=\{studioShellContext\?\.studioCountry\} \/>/)

console.log("date-locale-logic: ok")

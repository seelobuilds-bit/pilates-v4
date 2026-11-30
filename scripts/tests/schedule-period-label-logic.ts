import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { setViewerDateLocale } from "../../src/lib/date-locale"
import { formatScheduleDayLabel, formatScheduleWeekLabel } from "../../src/lib/schedule-period-label"

// The schedule toolbar's date must read the same on the server and in every browser, or the page
// throws a React error (29 Nov 2026: Intl's formatRange gave "23 – 29" on the server, "23–29" in Chrome).
const root = path.join(__dirname, "../..")
const day = (year: number, month: number, date: number) => new Date(year, month - 1, date)

const check = () => {
  setViewerDateLocale("IE")
  assert.equal(formatScheduleWeekLabel(day(2026, 11, 23), day(2026, 11, 29)), "23–29 Nov 2026")
  assert.equal(formatScheduleWeekLabel(day(2026, 11, 30), day(2026, 12, 6)), "30 Nov – 6 Dec 2026")
  assert.equal(formatScheduleWeekLabel(day(2026, 12, 28), day(2027, 1, 3)), "28 Dec 2026 – 3 Jan 2027")
  assert.equal(formatScheduleWeekLabel(day(2026, 8, 31), day(2026, 9, 6)), "31 Aug – 6 Sep 2026")
  assert.equal(formatScheduleDayLabel(day(2026, 11, 29)), "Sun 29 Nov 2026")

  setViewerDateLocale("US")
  assert.equal(formatScheduleWeekLabel(day(2026, 11, 23), day(2026, 11, 29)), "Nov 23–29, 2026")
  assert.equal(formatScheduleWeekLabel(day(2026, 11, 30), day(2026, 12, 6)), "Nov 30 – Dec 6, 2026")
  assert.equal(formatScheduleWeekLabel(day(2026, 12, 28), day(2027, 1, 3)), "Dec 28, 2026 – Jan 3, 2027")
  assert.equal(formatScheduleDayLabel(day(2026, 11, 29)), "Sun, Nov 29, 2026")

  // A place given directly wins over the signed-in studio's.
  assert.equal(formatScheduleWeekLabel(day(2026, 11, 23), day(2026, 11, 29), "IE"), "23–29 Nov 2026")
  setViewerDateLocale("IE")
}

check()

// Same text when the date library behaves differently: formatRange and toLocale… are never used.
const realFormatRange = Intl.DateTimeFormat.prototype.formatRange
const realToLocaleDateString = Date.prototype.toLocaleDateString
Intl.DateTimeFormat.prototype.formatRange = () => {
  throw new Error("formatRange must not be used for the schedule's date")
}
Date.prototype.toLocaleDateString = () => {
  throw new Error("toLocaleDateString must not be used for the schedule's date")
}
try {
  check()
} finally {
  Intl.DateTimeFormat.prototype.formatRange = realFormatRange
  Date.prototype.toLocaleDateString = realToLocaleDateString
}

// The page writes the toolbar date only in the browser (the server may be on another day) and uses
// these helpers, with no formatRange anywhere in the schedule's own files.
const schedulePage = readFileSync(path.join(root, "src/app/(dashboard)/studio/schedule/page.tsx"), "utf8")
assert.match(schedulePage, /formatScheduleWeekLabel\(weekDates\[0\], weekDates\[6\]\)/)
assert.match(schedulePage, /label=\{inBrowser \? periodLabel : /)
assert.match(schedulePage, /useSyncExternalStore\(subscribeNever, \(\) => true, \(\) => false\)/)
for (const file of [
  "src/app/(dashboard)/studio/schedule/page.tsx",
  "src/app/(dashboard)/studio/schedule/new-event/page.tsx",
  "src/components/schedule/day-timeline.tsx",
  "src/components/schedule/schedule-toolbar.tsx",
  "src/components/schedule/schedule-class-card.tsx",
  "src/lib/schedule-period-label.ts",
]) {
  const source = readFileSync(path.join(root, file), "utf8")
  assert.doesNotMatch(source, /\.formatRange\(/, `${file} does not use formatRange`)
  assert.doesNotMatch(source, /toLocaleDateString\(/, `${file} does not use toLocaleDateString`)
}

console.log("schedule period label logic: ok")

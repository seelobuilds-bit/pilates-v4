// The date shown in the schedule's toolbar: a week ("23–29 Nov 2026") or one day ("Sun 29 Nov 2026").
// Built from the shared date helpers' pieces, never Intl's formatRange or toLocale…: the server and
// each browser write those slightly differently (spaces around the dash, commas), and a page whose
// server text differs from the browser's throws a React error.

import { dateLocaleFor, formatLocalDate } from "./date-locale"

/**
 * "23–29 Nov 2026", "30 Nov – 6 Dec 2026", "29 Dec 2026 – 4 Jan 2027";
 * month first for US studios: "Nov 23–29, 2026", "Nov 30 – Dec 6, 2026".
 * `place` is a country or time zone; without one, the signed-in studio's choice is used.
 */
export function formatScheduleWeekLabel(start: Date, end: Date, place?: string | null) {
  const monthOf = (date: Date) => formatLocalDate(date, { month: "short" }, place)
  const startDay = String(start.getDate())
  const endDay = String(end.getDate())
  const startYear = String(start.getFullYear())
  const endYear = String(end.getFullYear())
  const sameYear = startYear === endYear
  const sameMonth = sameYear && start.getMonth() === end.getMonth()

  if (dateLocaleFor(place) === "en-US") {
    if (sameMonth) return `${monthOf(start)} ${startDay}–${endDay}, ${endYear}`
    if (sameYear) return `${monthOf(start)} ${startDay} – ${monthOf(end)} ${endDay}, ${endYear}`
    return `${monthOf(start)} ${startDay}, ${startYear} – ${monthOf(end)} ${endDay}, ${endYear}`
  }
  if (sameMonth) return `${startDay}–${endDay} ${monthOf(end)} ${endYear}`
  if (sameYear) return `${startDay} ${monthOf(start)} – ${endDay} ${monthOf(end)} ${endYear}`
  return `${startDay} ${monthOf(start)} ${startYear} – ${endDay} ${monthOf(end)} ${endYear}`
}

/** "Sun 29 Nov 2026" (US: "Sun, Nov 29, 2026"). */
export function formatScheduleDayLabel(date: Date, place?: string | null) {
  return formatLocalDate(date, { weekday: "short", day: "numeric", month: "short", year: "numeric" }, place)
}

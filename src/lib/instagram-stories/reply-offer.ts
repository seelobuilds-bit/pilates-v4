import { isInstantWithinAdvanceBookingWindow } from "../booking-window"
import { getDatePartsInTimeZone } from "../timezone"
import type { StoryDesignClass } from "./design"
import { spotsLeftLabel, storyDateLabel, storyShortDateLabel, storyTimeLabel } from "./logic"

// What a "Reply to book" DM (and the story's short link) offers. Only classes someone can still
// book: not cancelled, not hidden from the booking page, not started (with a short cut-off), and
// with a free place. When none of the story's classes can be booked any more, a few other classes
// with space in the next week instead, and when there are none of those either, the timetable.
// Plain logic, so the regression test can run it without a database.

/**
 * The booking page takes bookings until a class starts; the studio has no earlier cut-off. A link
 * sent a few minutes before the start would land on a class that starts during checkout, so stop
 * offering it this long before.
 */
export const STORY_OFFER_CUTOFF_MINUTES = 15
/** Other classes are suggested from this far ahead. */
export const STORY_ALTERNATIVE_HORIZON_DAYS = 7
export const STORY_MAX_ALTERNATIVES = 3
/** Within this many minutes of the story class's time of day counts as "a similar time". */
export const STORY_SIMILAR_TIME_MINUTES = 120
/** Instagram refuses longer DMs. */
export const INSTAGRAM_DM_MAX_LENGTH = 1000

export type StoryClassState = "open" | "full" | "closed" | "finished" | "cancelled" | "unavailable"

export type StoryClassStatus = {
  startTime: Date
  capacity: number
  /** Places taken, counted with PLACE_HOLDING_BOOKING_STATUSES like every "is it full?" check. */
  booked: number
  cancelled: boolean
  classTypeId: string
  teacherId: string
}

export type StoryVisibility = { hiddenClassTypeIds: readonly string[]; hiddenTeacherIds: readonly string[] }

/** The booking page hides these classes, so stories never promote them. */
export function isHiddenFromBookingPage(item: { classTypeId: string; teacherId?: string | null }, visibility: StoryVisibility) {
  return visibility.hiddenClassTypeIds.includes(item.classTypeId) || Boolean(item.teacherId && visibility.hiddenTeacherIds.includes(item.teacherId))
}

/** Whether one class on a story can still be booked from it. A missing class was removed from the timetable. */
export function storyClassState(session: StoryClassStatus | null, visibility: StoryVisibility, now: Date): StoryClassState {
  if (!session) return "unavailable"
  if (session.cancelled || session.capacity <= 0) return "cancelled"
  const minutesToStart = (session.startTime.getTime() - now.getTime()) / 60000
  if (minutesToStart <= 0) return "finished"
  if (minutesToStart < STORY_OFFER_CUTOFF_MINUTES) return "closed"
  if (isHiddenFromBookingPage(session, visibility)) return "unavailable"
  if (session.booked >= session.capacity) return "full"
  return "open"
}

/**
 * A class as saved on the story, with the date and time it has now: the studio may have moved it
 * since the story went up, and the DM, links and story page must follow the class, not the picture.
 * Unchanged when the class is gone (removed from the timetable) or still at the saved time.
 */
export function storyClassAsNow(saved: StoryDesignClass, live: { startTime: Date; timeZone: string } | null, usStyle: boolean): StoryDesignClass {
  if (!live || live.startTime.getTime() === new Date(saved.startTime).getTime()) return saved
  return {
    ...saved,
    startTime: live.startTime.toISOString(),
    dateLabel: storyDateLabel(live.startTime, live.timeZone, usStyle),
    shortDateLabel: storyShortDateLabel(live.startTime, live.timeZone, usStyle),
    timeLabel: storyTimeLabel(live.startTime, live.timeZone),
  }
}

/** What the story page shows next to a class. */
export function storyClassStateLabel(state: StoryClassState, spotsLeft: number) {
  switch (state) {
    case "open":
      return spotsLeftLabel(spotsLeft)
    case "full":
      return "Full"
    case "closed":
      return "Booking closed"
    case "finished":
      return "Finished"
    case "cancelled":
      return "Cancelled"
    default:
      return "Not available"
  }
}

export type StoryAlternativeCandidate = {
  id: string
  startTime: Date
  capacity: number
  booked: number
  classTypeId: string
  teacherId?: string | null
  /** The class's own time zone, for "a similar time of day". */
  timeZone: string
}

export type StoryAlternativeTarget = { classTypeId: string; teacherId: string | null; startTime: Date; timeZone: string }

/**
 * The studio's normal booking window (Booking flow: how many days ahead, and "bookings open from"),
 * the one the public timetable and checkout use for someone without a membership. Suggestions stay
 * inside it, even though their signed links could open further ahead.
 */
export type StoryBookingWindow = { maxAdvanceBookingDays: number; bookingStartDate: string | null }

function minuteOfDay(start: Date, timeZone: string) {
  const [hour, minute] = getDatePartsInTimeZone(start, timeZone).time.split(":").map(Number)
  return hour * 60 + minute
}

function timeOfDayGap(a: number, b: number) {
  const gap = Math.abs(a - b)
  return Math.min(gap, 24 * 60 - gap)
}

/**
 * Up to three other classes with space in the next week (and inside the studio's normal booking
 * window), for someone whose story class is full or over. Same class type first, then the same
 * teacher, then a similar time of day; the soonest first within each. `candidates` should already
 * be the stories' own list (loadStoryClasses: not cancelled, not hidden, names hidden when the
 * studio hides them); hidden ones are dropped again here.
 */
export function chooseStoryAlternatives<C extends StoryAlternativeCandidate>(params: {
  targets: readonly StoryAlternativeTarget[]
  candidates: readonly C[]
  excludeIds: Iterable<string>
  visibility: StoryVisibility
  bookingWindow: StoryBookingWindow
  now: Date
  limit?: number
  horizonDays?: number
}): C[] {
  const exclude = new Set(params.excludeIds)
  const earliest = params.now.getTime() + STORY_OFFER_CUTOFF_MINUTES * 60000
  const latest = params.now.getTime() + (params.horizonDays ?? STORY_ALTERNATIVE_HORIZON_DAYS) * 24 * 3600000
  const typeIds = new Set(params.targets.map((target) => target.classTypeId))
  const teacherIds = new Set(params.targets.map((target) => target.teacherId).filter((id): id is string => Boolean(id)))
  const targetMinutes = params.targets.map((target) => minuteOfDay(target.startTime, target.timeZone))

  const ranked = params.candidates
    .filter((candidate) => {
      const start = candidate.startTime.getTime()
      return (
        !exclude.has(candidate.id) &&
        candidate.capacity > 0 &&
        candidate.booked < candidate.capacity &&
        start >= earliest &&
        start <= latest &&
        !isHiddenFromBookingPage(candidate, params.visibility) &&
        isInstantWithinAdvanceBookingWindow({
          instant: candidate.startTime,
          timeZone: candidate.timeZone,
          maxAdvanceBookingDays: params.bookingWindow.maxAdvanceBookingDays,
          bookingStartDate: params.bookingWindow.bookingStartDate,
          now: params.now,
        })
      )
    })
    .map((candidate) => {
      const minutes = minuteOfDay(candidate.startTime, candidate.timeZone)
      const similarTime = targetMinutes.some((target) => timeOfDayGap(target, minutes) <= STORY_SIMILAR_TIME_MINUTES)
      return {
        candidate,
        key: [
          typeIds.has(candidate.classTypeId) ? 0 : 1,
          candidate.teacherId && teacherIds.has(candidate.teacherId) ? 0 : 1,
          similarTime ? 0 : 1,
          candidate.startTime.getTime(),
        ],
      }
    })
    .sort((a, b) => {
      for (let index = 0; index < a.key.length; index += 1) {
        if (a.key[index] !== b.key[index]) return a.key[index] - b.key[index]
      }
      return a.candidate.id.localeCompare(b.candidate.id)
    })
  return ranked.slice(0, params.limit ?? STORY_MAX_ALTERNATIVES).map((item) => item.candidate)
}

/** Why none of a story's classes can be booked, for the first words of the DM. */
export type StoryUnavailableReason = "full" | "finished" | "unavailable"

export function storyUnavailableReason(states: readonly StoryClassState[]): StoryUnavailableReason {
  if (states.length > 0 && states.every((state) => state === "full")) return "full"
  if (states.length > 0 && states.every((state) => state === "finished" || state === "closed")) return "finished"
  return "unavailable"
}

export function storyUnavailableSorry(reason: StoryUnavailableReason, classCount: number) {
  const several = classCount > 1
  if (reason === "full") return several ? "Sorry, those classes are now full!" : "Sorry, that class is now full!"
  if (reason === "finished") return several ? "Sorry, booking has closed for those classes!" : "Sorry, booking has closed for that class!"
  return several ? "Sorry, those classes can't be booked any more!" : "Sorry, that class can't be booked any more!"
}

export type StoryAlternativeLine = { className: string; dateLabel: string; timeLabel: string; teacherName: string | null; bookingUrl: string }

function alternativeLine(item: StoryAlternativeLine) {
  const teacher = item.teacherName ? ` with ${item.teacherName}` : ""
  return `${item.className}, ${item.dateLabel} at ${item.timeLabel}${teacher}:\n${item.bookingUrl}`
}

/**
 * The DM when none of the story's classes can be booked: a few others with space, each with its
 * own link, and the timetable. With nothing else free in the next week, the timetable only.
 * Suggestions are dropped from the end if the DM would pass Instagram's 1,000 characters.
 */
export function storyAlternativesReplyMessage(params: {
  reason: StoryUnavailableReason
  classCount: number
  alternatives: readonly StoryAlternativeLine[]
  timetableUrl: string
}) {
  const sorry = storyUnavailableSorry(params.reason, params.classCount)
  const timetableOnly = `${sorry} Here's our timetable to find another class:\n${params.timetableUrl}`
  for (let count = Math.min(params.alternatives.length, STORY_MAX_ALTERNATIVES); count > 0; count -= 1) {
    const shown = params.alternatives.slice(0, count)
    const intro = count === 1 ? "This one has space:" : "These have space:"
    const message = `${sorry} ${intro}\n\n${shown.map(alternativeLine).join("\n\n")}\n\nOr see the full timetable:\n${params.timetableUrl}`
    if (message.length <= INSTAGRAM_DM_MAX_LENGTH) return message
  }
  return timetableOnly
}

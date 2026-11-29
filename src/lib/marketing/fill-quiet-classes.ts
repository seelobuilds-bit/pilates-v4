// "Fill quiet classes" (balance push, 29 Nov 2026): an automatic email that finds an upcoming class
// running low and emails the members who regularly come to that same class (same class type, same
// weekday, same start time, same location): "We see you often come to Reformer on Tuesdays at
// 6:30pm. There's a spot free in tomorrow's class." It is an ordinary automation (same test send,
// On/Off, editable email and results); only who gets it, and when, is special.
//
// Pure: no database. The builder pages, the API, the worker and the logic tests share it.

import type { MarketingEmailBuilderDocument } from "../marketing-message-preview"
import { formatDateInTimeZone, formatTimeInTimeZone, getDatePartsInTimeZone, zonedDateTimeToUtc } from "../timezone"

export const FILL_QUIET_CLASSES_TRIGGER = "FILL_QUIET_CLASSES" as const
/** CURRENT's per-studio switch (HQ > Features & rules > Marketing). Off for every studio by default. */
export const FILL_QUIET_CLASSES_SWITCH = "marketing.fillQuietClasses" as const
/** /studio/marketing/automations/new?recipe=fill-quiet-classes fills everything in. */
export const FILL_QUIET_CLASSES_RECIPE_KEY = "fill-quiet-classes"

/** Same as the other automatic marketing emails: only between 09:00 and 21:00 studio time. */
export const FILL_QUIET_CLASSES_SENDING_HOURS = { start: "09:00", end: "21:00" } as const
/** Never emailed about a class that starts sooner than this. */
export const FILL_QUIET_CLASSES_MIN_MINUTES_BEFORE_START = 60

export type FillQuietClassesRule = "percent" | "people"

export type FillQuietClassesSettings = {
  /** The class starts at least this many hours from now... */
  windowStartHours: number
  /** ...and at most this many hours from now. */
  windowEndHours: number
  /** "percent": less than fillBelowPercent full. "people": fewer than fewerThanPeople booked. */
  quietRule: FillQuietClassesRule
  fillBelowPercent: number
  fewerThanPeople: number
  /** A regular: booked this class (same weekday, time, type, location) at least this many times... */
  minVisits: number
  /** ...in this many weeks before today. */
  lookbackWeeks: number
  /** Nobody gets more than one of these emails in this many days. */
  cooldownDays: number
  /** At most this many people are emailed about one class, best matches first. */
  maxPerClass: number
}

export const FILL_QUIET_CLASSES_DEFAULTS: FillQuietClassesSettings = {
  windowStartHours: 24,
  windowEndHours: 36,
  quietRule: "percent",
  fillBelowPercent: 50,
  fewerThanPeople: 4,
  minVisits: 3,
  lookbackWeeks: 8,
  cooldownDays: 7,
  maxPerClass: 20,
}

export const FILL_QUIET_CLASSES_LIMITS = {
  windowStartHours: { min: 1, max: 168 },
  windowEndHours: { min: 2, max: 168 },
  fillBelowPercent: { min: 1, max: 100 },
  fewerThanPeople: { min: 1, max: 200 },
  minVisits: { min: 1, max: 50 },
  lookbackWeeks: { min: 1, max: 26 },
  cooldownDays: { min: 0, max: 90 },
  maxPerClass: { min: 1, max: 200 },
} as const

function wholeNumber(value: unknown, fallback: number, limits: { min: number; max: number }) {
  if (value === null || value === undefined || value === "") return fallback
  const parsed = typeof value === "number" ? value : Number(String(value).trim())
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(limits.max, Math.max(limits.min, Math.floor(parsed)))
}

/** Whatever was saved or typed, a usable set of settings. Blank or broken values fall back to the defaults. */
export function normalizeFillQuietClassesSettings(raw: unknown): FillQuietClassesSettings {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const d = FILL_QUIET_CLASSES_DEFAULTS
  const L = FILL_QUIET_CLASSES_LIMITS
  const windowStartHours = wholeNumber(input.windowStartHours, d.windowStartHours, L.windowStartHours)
  let windowEndHours = wholeNumber(input.windowEndHours, d.windowEndHours, L.windowEndHours)
  // The window always has some length: "from 24 to 24 hours" would never match anything.
  if (windowEndHours <= windowStartHours) windowEndHours = Math.min(L.windowEndHours.max, windowStartHours + 1)
  return {
    windowStartHours: Math.min(windowStartHours, windowEndHours - 1),
    windowEndHours,
    quietRule: input.quietRule === "people" ? "people" : "percent",
    fillBelowPercent: wholeNumber(input.fillBelowPercent, d.fillBelowPercent, L.fillBelowPercent),
    fewerThanPeople: wholeNumber(input.fewerThanPeople, d.fewerThanPeople, L.fewerThanPeople),
    minVisits: wholeNumber(input.minVisits, d.minVisits, L.minVisits),
    lookbackWeeks: wholeNumber(input.lookbackWeeks, d.lookbackWeeks, L.lookbackWeeks),
    cooldownDays: wholeNumber(input.cooldownDays, d.cooldownDays, L.cooldownDays),
    maxPerClass: wholeNumber(input.maxPerClass, d.maxPerClass, L.maxPerClass),
  }
}

/** The start times a class must fall between to be looked at now. */
export function fillQuietClassesWindow(now: Date, settings: FillQuietClassesSettings) {
  const startHours = Math.max(settings.windowStartHours, FILL_QUIET_CLASSES_MIN_MINUTES_BEFORE_START / 60)
  return {
    from: new Date(now.getTime() + startHours * 3600000),
    to: new Date(now.getTime() + settings.windowEndHours * 3600000),
  }
}

/** Running low: places are left, and it is under the share (or number) the studio chose. */
export function isClassQuiet(input: { booked: number; capacity: number }, settings: FillQuietClassesSettings) {
  if (!(input.capacity > 0) || input.booked >= input.capacity) return false
  if (settings.quietRule === "people") return input.booked < settings.fewerThanPeople
  return (input.booked / input.capacity) * 100 < settings.fillBelowPercent
}

function minutesOfDay(value: string) {
  const [hour, minute] = value.split(":").map(Number)
  return hour * 60 + minute
}

/** True between 09:00 and 21:00 studio time. */
export function isWithinFillQuietClassesSendingHours(now: Date, timeZone: string) {
  const local = minutesOfDay(getDatePartsInTimeZone(now, timeZone).time)
  return local >= minutesOfDay(FILL_QUIET_CLASSES_SENDING_HOURS.start) && local < minutesOfDay(FILL_QUIET_CLASSES_SENDING_HOURS.end)
}

/** The next 09:00 studio time after `now` (today's if it is still before 09:00). */
export function nextFillQuietClassesSendingStart(now: Date, timeZone: string) {
  const { date } = getDatePartsInTimeZone(now, timeZone)
  const today = zonedDateTimeToUtc({ date, time: FILL_QUIET_CLASSES_SENDING_HOURS.start, timeZone })
  if (today.getTime() > now.getTime()) return today
  const tomorrow = getDatePartsInTimeZone(new Date(today.getTime() + 26 * 3600000), timeZone).date
  return zonedDateTimeToUtc({ date: tomorrow, time: FILL_QUIET_CLASSES_SENDING_HOURS.start, timeZone })
}

/**
 * "Tue|18:30": the weekday and start time a class runs at, in its own time zone. Two classes with the
 * same key are "the same class at the same time", whatever the date and across summer time changes.
 */
export function classSlotKey(startTime: Date, timeZone: string) {
  const parts = getDatePartsInTimeZone(startTime, timeZone)
  return `${parts.weekdayShort}|${parts.time}`
}

export type PastClassVisit = {
  clientId: string
  classSessionId: string
  startTime: Date
  classTypeId: string
  locationId: string
  /** The past class's own time zone. */
  timeZone: string
}

export type FillQuietClassTarget = {
  startTime: Date
  classTypeId: string
  locationId: string
  timeZone: string
}

export type RegularMember = {
  clientId: string
  visits: number
  lastVisit: Date
}

/**
 * The regulars of a class: people who booked the same class type, at the same location, on the same
 * weekday at the same start time, at least `minVisits` times (each class counted once per person).
 * Best matches first: most visits, then the most recent visit, then id (so the order is stable).
 */
export function findRegularMembers(
  target: FillQuietClassTarget,
  visits: readonly PastClassVisit[],
  minVisits: number
): RegularMember[] {
  const slot = classSlotKey(target.startTime, target.timeZone)
  const perClient = new Map<string, { sessions: Set<string>; lastVisit: Date }>()
  for (const visit of visits) {
    if (visit.classTypeId !== target.classTypeId || visit.locationId !== target.locationId) continue
    if (visit.startTime.getTime() >= target.startTime.getTime()) continue
    if (classSlotKey(visit.startTime, visit.timeZone) !== slot) continue
    const entry = perClient.get(visit.clientId) || { sessions: new Set<string>(), lastVisit: visit.startTime }
    entry.sessions.add(visit.classSessionId)
    if (visit.startTime.getTime() > entry.lastVisit.getTime()) entry.lastVisit = visit.startTime
    perClient.set(visit.clientId, entry)
  }
  const threshold = Math.max(1, Math.floor(minVisits))
  return [...perClient.entries()]
    .map(([clientId, entry]) => ({ clientId, visits: entry.sessions.size, lastVisit: entry.lastVisit }))
    .filter((member) => member.visits >= threshold)
    .sort(
      (a, b) =>
        b.visits - a.visits ||
        b.lastVisit.getTime() - a.lastVisit.getTime() ||
        (a.clientId < b.clientId ? -1 : a.clientId > b.clientId ? 1 : 0)
    )
}

export type FillQuietClassExclusions = {
  /** Booked into this class already, or on its waiting list. */
  alreadyInClass: ReadonlySet<string>
  /** No email marketing consent, no usable email, account switched off, or the email bounced or complained before. */
  cannotEmail: ReadonlySet<string>
  /** Had (or is about to get) one of these emails within the cool-down. */
  emailedRecently: ReadonlySet<string>
  /** Already emailed (or queued) about this very class. */
  emailedForThisClass: ReadonlySet<string>
  /** Not in the automation's chosen groups (when it has any). */
  outsideGroups?: ReadonlySet<string>
}

/**
 * Who to email about one class, best matches first, never more than the cap. `alreadyQueued` is how
 * many people were already emailed (or queued) about this class, so later passes top up to the cap
 * instead of going past it.
 */
export function pickFillQuietClassRecipients(params: {
  regulars: readonly RegularMember[]
  exclusions: FillQuietClassExclusions
  maxPerClass: number
  alreadyQueued: number
}): RegularMember[] {
  const room = Math.max(0, Math.floor(params.maxPerClass) - Math.max(0, params.alreadyQueued))
  if (room === 0) return []
  const { alreadyInClass, cannotEmail, emailedRecently, emailedForThisClass, outsideGroups } = params.exclusions
  const picked: RegularMember[] = []
  for (const member of params.regulars) {
    if (picked.length >= room) break
    const id = member.clientId
    if (alreadyInClass.has(id) || cannotEmail.has(id) || emailedRecently.has(id) || emailedForThisClass.has(id)) continue
    if (outsideGroups?.has(id)) continue
    picked.push(member)
  }
  return picked
}

/** One email per member per class, whichever "fill quiet classes" automation sends it. */
export function fillQuietClassIdempotencyKey(classSessionId: string, clientId: string) {
  return `fill-quiet-class:${classSessionId}:client:${clientId}`
}

/** "today", "tomorrow" or the weekday ("Friday"), in the class's own time zone. */
export function describeClassDay(startTime: Date, now: Date, timeZone: string) {
  const classDate = getDatePartsInTimeZone(startTime, timeZone).date
  const today = getDatePartsInTimeZone(now, timeZone).date
  if (classDate === today) return "today"
  const tomorrow = getDatePartsInTimeZone(new Date(now.getTime() + 24 * 3600000), timeZone).date
  // Around a summer time change "24 hours later" can still be today; step a little further.
  const tomorrowSafe = tomorrow === today ? getDatePartsInTimeZone(new Date(now.getTime() + 26 * 3600000), timeZone).date : tomorrow
  if (classDate === tomorrowSafe) return "tomorrow"
  return formatDateInTimeZone(startTime, timeZone, { weekday: "long" })
}

export function describeSpotsLeft(spotsLeft: number) {
  return `${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"}`
}

/** The class details an email about it fills in. */
export function buildFillQuietClassVars(input: {
  className: string
  startTime: Date
  timeZone: string
  now: Date
  locationName: string
  teacherName: string
  spotsLeft: number
  visits: number
  classBookingLink: string | null
}): Record<string, string> {
  const time = formatTimeInTimeZone(input.startTime, input.timeZone)
  const date = formatDateInTimeZone(input.startTime, input.timeZone, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
  const vars: Record<string, string> = {
    className: input.className,
    classWeekday: formatDateInTimeZone(input.startTime, input.timeZone, { weekday: "long" }),
    classDay: describeClassDay(input.startTime, input.now, input.timeZone),
    date,
    time,
    classDate: date,
    classTime: time,
    locationName: input.locationName,
    teacherName: input.teacherName,
    spotsLeft: describeSpotsLeft(input.spotsLeft),
    timesBooked: String(input.visits),
  }
  if (input.classBookingLink) vars.classBookingLink = input.classBookingLink
  return vars
}

/** Plain words for the switch-on box and the builder. */
export function describeFillQuietClassesRule(settings: FillQuietClassesSettings) {
  const quiet =
    settings.quietRule === "people"
      ? `fewer than ${settings.fewerThanPeople} ${settings.fewerThanPeople === 1 ? "person" : "people"} booked`
      : `less than ${settings.fillBelowPercent}% full`
  return (
    `When a class starting in ${settings.windowStartHours} to ${settings.windowEndHours} hours is ${quiet}, ` +
    `up to ${settings.maxPerClass} of its regulars get it: people who booked that same class (same day, time and place) ` +
    `at least ${settings.minVisits} ${settings.minVisits === 1 ? "time" : "times"} in the last ${settings.lookbackWeeks} ` +
    `${settings.lookbackWeeks === 1 ? "week" : "weeks"}.`
  )
}

/** What the builder fills in. Saved as a draft: it never sends until the studio switches it on. */
export const FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS = {
  name: "Fill quiet classes",
  trigger: FILL_QUIET_CLASSES_TRIGGER,
  stopOnBooking: false,
  stopOnReply: false,
  subject: "A spot is free in {classDay}'s {className}",
  preheader: "Your usual class has room. Book it in one tap.",
}

export const FILL_QUIET_CLASSES_BUTTON_ID = "fill-quiet-class-button"

/** The ready-made email. Every word can be changed in the builder. */
export function buildFillQuietClassesEmail(): MarketingEmailBuilderDocument {
  return {
    version: 1,
    settings: { showHeader: true, showLogo: true, showFooter: true, headerAlign: "left" },
    blocks: [
      {
        id: "heading-1",
        type: "heading",
        content: "Your usual class has a free spot",
        align: "left",
        spacingY: 18,
      },
      {
        id: "text-1",
        type: "text",
        content:
          "Hi {firstName},\n\nWe see you often come to {className} on {classWeekday}s at {time}. There's a spot free in {classDay}'s class at {locationName}, and we'd love to see you there.",
        align: "left",
        spacingY: 18,
      },
      {
        id: FILL_QUIET_CLASSES_BUTTON_ID,
        type: "button",
        label: "Book my spot",
        url: "{classBookingLink}",
        align: "left",
        spacingY: 22,
      },
      {
        id: "text-2",
        type: "text",
        content: "Can't make it this time? No problem, see you soon.\n\n{studioName}",
        align: "left",
        spacingY: 18,
      },
    ],
  }
}

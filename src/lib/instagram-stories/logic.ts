import { randomInt } from "node:crypto"
import { getDatePartsInTimeZone, zonedDateTimeToUtc } from "../timezone"

// Auto stories: CURRENT posts an Instagram story for classes that are still quiet, by the owner's
// own rules (Marketing > Social > Auto stories). Charlie's decision (28 Sep 2026): no approval step.
// Since Tommy's ask (15 Oct 2026) one story can hold several classes: the rules can group the quiet
// classes that are due, and the owner can pick classes and post a story straight away.
// Everything in this file is plain logic so the regression test can run it without a database.

export const STORY_CALLS_TO_ACTION = ["REPLY", "LINK", "BIO"] as const
export type StoryCallToAction = (typeof STORY_CALLS_TO_ACTION)[number]

export const STORY_DESIGNS = ["BRAND", "LIGHT"] as const
export type StoryDesignStyle = (typeof STORY_DESIGNS)[number]

export type StorySettings = {
  isActive: boolean
  maxPerDay: number
  quietStart: string
  quietEnd: string
  callToAction: StoryCallToAction
  design: StoryDesignStyle
  headline: string
  /** Up to this many quiet classes go into one automatic story (1 = a story per class). */
  classesPerStory: number
}

export type StoryRule = {
  id?: string
  name: string
  isActive: boolean
  fillBelowPercent: number
  hoursBefore: number
  classTypeIds: string[]
  locationIds: string[]
}

export const STORY_DEFAULT_SETTINGS: StorySettings = {
  isActive: false,
  maxPerDay: 2,
  quietStart: "21:00",
  quietEnd: "08:00",
  callToAction: "REPLY",
  design: "BRAND",
  headline: "Spaces available",
  classesPerStory: 1,
}

export const STORY_DEFAULT_RULE: StoryRule = {
  name: "Quiet class",
  isActive: true,
  fillBelowPercent: 40,
  hoursBefore: 24,
  classTypeIds: [],
  locationIds: [],
}

export const STORY_LIMITS = {
  maxRules: 5,
  maxPerDay: { min: 1, max: 5 },
  fillBelowPercent: { min: 5, max: 95 },
  hoursBefore: { min: 2, max: 72 },
  ruleNameLength: 40,
  headlineLength: 32,
  /** More than four classes stop reading clearly on a 1080x1920 story. */
  classesPerStory: { min: 1, max: 4 },
  /** The owner can pick classes from the next seven days. */
  pickHorizonHours: 168,
} as const

/** Never post for a class starting sooner than this: there is too little time to see it and book. */
export const MIN_MINUTES_BEFORE_START = 60

/** Statuses that used up one of the day's stories. A failed post does not count. */
export const STORY_POST_COUNTED_STATUSES = ["POSTING", "WAITING", "RETRYING", "POSTED", "SIMULATED"] as const
export type StoryPostStatus = (typeof STORY_POST_COUNTED_STATUSES)[number] | "FAILED"

export class StoryInputError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

function readInteger(raw: unknown) {
  const value = typeof raw === "string" && raw.trim() ? Number(raw) : raw
  return typeof value === "number" && Number.isInteger(value) ? value : null
}

function readText(raw: unknown) {
  return typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : ""
}

function readIdList(raw: unknown) {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)))]
}

function inRange(value: number | null, range: { min: number; max: number }) {
  return value !== null && value >= range.min && value <= range.max
}

export function parseStorySettingsInput(raw: unknown): StorySettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new StoryInputError("Send the story settings.")
  const input = raw as Record<string, unknown>
  const maxPerDay = readInteger(input.maxPerDay)
  if (!inRange(maxPerDay, STORY_LIMITS.maxPerDay)) {
    throw new StoryInputError(`Stories a day must be a whole number from ${STORY_LIMITS.maxPerDay.min} to ${STORY_LIMITS.maxPerDay.max}.`)
  }
  const quietStart = readText(input.quietStart)
  const quietEnd = readText(input.quietEnd)
  if (!TIME_PATTERN.test(quietStart) || !TIME_PATTERN.test(quietEnd)) {
    throw new StoryInputError("Quiet hours need a start and end time, like 21:00 and 08:00.")
  }
  const callToAction = STORY_CALLS_TO_ACTION.find((value) => value === input.callToAction)
  if (!callToAction) throw new StoryInputError("Choose how people book from the story.")
  const design = STORY_DESIGNS.find((value) => value === input.design)
  if (!design) throw new StoryInputError("Choose a story design.")
  const headline = readText(input.headline) || STORY_DEFAULT_SETTINGS.headline
  if (headline.length > STORY_LIMITS.headlineLength) {
    throw new StoryInputError(`The top line can be up to ${STORY_LIMITS.headlineLength} characters.`)
  }
  // Missing means one class per story, as before the setting existed.
  const classesPerStory = input.classesPerStory === undefined ? STORY_DEFAULT_SETTINGS.classesPerStory : readInteger(input.classesPerStory)
  if (!inRange(classesPerStory, STORY_LIMITS.classesPerStory)) {
    throw new StoryInputError(`Classes in each story must be from ${STORY_LIMITS.classesPerStory.min} to ${STORY_LIMITS.classesPerStory.max}.`)
  }
  return {
    isActive: input.isActive === true,
    maxPerDay: maxPerDay as number,
    quietStart,
    quietEnd,
    callToAction,
    design,
    headline,
    classesPerStory: classesPerStory as number,
  }
}

/** The classes the owner ticked for a story they post themselves: one to four, no repeats. */
export function parseStoryPickInput(raw: unknown) {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  if (!Array.isArray(input.classSessionIds)) throw new StoryInputError("Pick the classes for the story.")
  const ids = readIdList(input.classSessionIds)
  if (ids.length !== input.classSessionIds.length) throw new StoryInputError("One of the picked classes is not valid.")
  if (ids.length < 1) throw new StoryInputError("Pick at least one class.")
  if (ids.length > STORY_LIMITS.classesPerStory.max) {
    throw new StoryInputError(`A story can show up to ${STORY_LIMITS.classesPerStory.max} classes.`)
  }
  return { classSessionIds: ids }
}

export function parseStoryRulesInput(raw: unknown): StoryRule[] {
  if (!Array.isArray(raw)) throw new StoryInputError("Send the story rules.")
  if (raw.length > STORY_LIMITS.maxRules) throw new StoryInputError(`A studio can have up to ${STORY_LIMITS.maxRules} rules.`)
  return raw.map((item, index) => {
    if (!item || typeof item !== "object") throw new StoryInputError(`Rule ${index + 1} is empty.`)
    const input = item as Record<string, unknown>
    const name = readText(input.name) || `Rule ${index + 1}`
    if (name.length > STORY_LIMITS.ruleNameLength) {
      throw new StoryInputError(`Rule names can be up to ${STORY_LIMITS.ruleNameLength} characters.`)
    }
    const fillBelowPercent = readInteger(input.fillBelowPercent)
    if (!inRange(fillBelowPercent, STORY_LIMITS.fillBelowPercent)) {
      throw new StoryInputError(`"${name}": the fill level must be from ${STORY_LIMITS.fillBelowPercent.min}% to ${STORY_LIMITS.fillBelowPercent.max}%.`)
    }
    const hoursBefore = readInteger(input.hoursBefore)
    if (!inRange(hoursBefore, STORY_LIMITS.hoursBefore)) {
      throw new StoryInputError(`"${name}": the hours before the class must be from ${STORY_LIMITS.hoursBefore.min} to ${STORY_LIMITS.hoursBefore.max}.`)
    }
    const id = typeof input.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(input.id) ? input.id : undefined
    return {
      ...(id ? { id } : {}),
      name,
      isActive: input.isActive !== false,
      fillBelowPercent: fillBelowPercent as number,
      hoursBefore: hoursBefore as number,
      classTypeIds: readIdList(input.classTypeIds),
      locationIds: readIdList(input.locationIds),
    }
  })
}

function minutesOfDay(value: string) {
  const [hour, minute] = value.split(":").map(Number)
  return hour * 60 + minute
}

/** Quiet hours are studio time. The same start and end means no quiet hours. */
export function isInQuietHours(now: Date, timeZone: string, quietStart: string, quietEnd: string) {
  if (!TIME_PATTERN.test(quietStart) || !TIME_PATTERN.test(quietEnd)) return false
  const start = minutesOfDay(quietStart)
  const end = minutesOfDay(quietEnd)
  if (start === end) return false
  const local = minutesOfDay(getDatePartsInTimeZone(now, timeZone).time)
  return start < end ? local >= start && local < end : local >= start || local < end
}

/** The start of "today" in the studio's time zone, for the stories-a-day limit. */
export function studioDayStartUtc(now: Date, timeZone: string) {
  const { date } = getDatePartsInTimeZone(now, timeZone)
  return zonedDateTimeToUtc({ date, time: "00:00", timeZone })
}

/** When quiet hours next end, for "will post at 08:00" in the Coming up list. */
export function quietHoursEndAfter(now: Date, timeZone: string, quietEnd: string) {
  const { date } = getDatePartsInTimeZone(now, timeZone)
  const today = zonedDateTimeToUtc({ date, time: quietEnd, timeZone })
  if (today.getTime() > now.getTime()) return today
  const tomorrow = getDatePartsInTimeZone(new Date(today.getTime() + 26 * 60 * 60 * 1000), timeZone).date
  return zonedDateTimeToUtc({ date: tomorrow, time: quietEnd, timeZone })
}

export type StoryClassCandidate = {
  id: string
  startTime: Date
  capacity: number
  booked: number
  classTypeId: string
  locationId: string
}

/** Every class in a saved story. Stories from before several classes were possible have one. */
export function storyPostClassIds(post: { classSessionId: string; classSessionIds?: string[] | null }) {
  return post.classSessionIds && post.classSessionIds.length > 0 ? post.classSessionIds : [post.classSessionId]
}

export function isBelowFill(booked: number, capacity: number, fillBelowPercent: number) {
  // Whole numbers only, so 4 of 10 is exactly 40% and does not count as "under 40%".
  return capacity > 0 && booked * 100 < fillBelowPercent * capacity
}

export function fillPercent(booked: number, capacity: number) {
  return capacity > 0 ? Math.round((booked / capacity) * 100) : 0
}

function ruleCoversClass(rule: StoryRule, candidate: StoryClassCandidate) {
  if (rule.classTypeIds.length > 0 && !rule.classTypeIds.includes(candidate.classTypeId)) return false
  if (rule.locationIds.length > 0 && !rule.locationIds.includes(candidate.locationId)) return false
  return true
}

/** The first active rule a class meets right now, or null. Full or started-soon classes never match. */
export function matchStoryRule<R extends StoryRule>(candidate: StoryClassCandidate, rules: readonly R[], now: Date): R | null {
  if (candidate.capacity <= 0 || candidate.booked >= candidate.capacity) return null
  const minutesUntilStart = (candidate.startTime.getTime() - now.getTime()) / 60000
  if (minutesUntilStart < MIN_MINUTES_BEFORE_START) return null
  for (const rule of rules) {
    if (!rule.isActive || !ruleCoversClass(rule, candidate)) continue
    if (minutesUntilStart > rule.hoursBefore * 60) continue
    if (isBelowFill(candidate.booked, candidate.capacity, rule.fillBelowPercent)) return rule
  }
  return null
}

export type StoryPlanDecision =
  | "post"
  | "waiting_quiet_hours"
  | "waiting_daily_limit"
  | "waiting_turn"
  | "not_in_window_yet"
  | "misses_quiet_hours"

export type StoryPlanItem<R extends StoryRule = StoryRule> = {
  classId: string
  decision: StoryPlanDecision
  rule: R
  /** For "post": how many classes go into that story (more than one when the owner groups classes). */
  storySize?: number
  /** For not_in_window_yet: the first time a story could go up (after quiet hours, if they are in the way). */
  checkFrom?: Date
}

/**
 * What the sweep would do now. At most one new story per studio per run (the sweep runs every ten
 * minutes, so two stories never go up in the same minute). The soonest class goes first. With
 * classesPerStory above one, the next quiet classes that are also due right now share that story.
 */
export function planStoryRun<R extends StoryRule>(params: {
  now: Date
  timeZone: string
  settings: Pick<StorySettings, "maxPerDay" | "quietStart" | "quietEnd"> & Partial<Pick<StorySettings, "classesPerStory">>
  rules: readonly R[]
  candidates: readonly StoryClassCandidate[]
  postedClassIds: ReadonlySet<string>
  postsToday: number
}): StoryPlanItem<R>[] {
  const quiet = isInQuietHours(params.now, params.timeZone, params.settings.quietStart, params.settings.quietEnd)
  let remaining = Math.max(0, params.settings.maxPerDay - params.postsToday)
  const storyLimit = Math.min(STORY_LIMITS.classesPerStory.max, Math.max(1, params.settings.classesPerStory ?? 1))
  const story: StoryPlanItem<R>[] = []
  const plan: StoryPlanItem<R>[] = []
  const ordered = [...params.candidates].sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  for (const candidate of ordered) {
    if (params.postedClassIds.has(candidate.id)) continue
    const rule = matchStoryRule(candidate, params.rules, params.now)
    if (!rule) {
      const later = laterStoryRule(candidate, params.rules, params.now)
      if (later) {
        const opensAt = firstPostableTime(later.checkFrom, params.timeZone, params.settings)
        plan.push(
          tooLateToPost(opensAt, candidate.startTime)
            ? { classId: candidate.id, decision: "misses_quiet_hours", rule: later.rule }
            : { classId: candidate.id, decision: "not_in_window_yet", rule: later.rule, checkFrom: opensAt }
        )
      }
      continue
    }
    if (quiet && tooLateToPost(firstPostableTime(params.now, params.timeZone, params.settings), candidate.startTime)) {
      plan.push({ classId: candidate.id, decision: "misses_quiet_hours", rule })
    } else if (quiet) plan.push({ classId: candidate.id, decision: "waiting_quiet_hours", rule })
    else if (story.length > 0 && story.length < storyLimit) {
      const item: StoryPlanItem<R> = { classId: candidate.id, decision: "post", rule }
      story.push(item)
      plan.push(item)
    } else if (remaining <= 0) plan.push({ classId: candidate.id, decision: "waiting_daily_limit", rule })
    else if (story.length > 0) plan.push({ classId: candidate.id, decision: "waiting_turn", rule })
    else {
      const item: StoryPlanItem<R> = { classId: candidate.id, decision: "post", rule }
      story.push(item)
      plan.push(item)
      remaining -= 1
    }
  }
  for (const item of story) item.storySize = story.length
  return plan
}

/** The first moment from `from` that is outside quiet hours. */
function firstPostableTime(from: Date, timeZone: string, settings: Pick<StorySettings, "quietStart" | "quietEnd">) {
  return isInQuietHours(from, timeZone, settings.quietStart, settings.quietEnd) ? quietHoursEndAfter(from, timeZone, settings.quietEnd) : from
}

function tooLateToPost(postAt: Date, startTime: Date) {
  return startTime.getTime() - postAt.getTime() < MIN_MINUTES_BEFORE_START * 60000
}

/** A class that is quiet now but not yet inside a rule's hours: when that rule will first look at it. */
function laterStoryRule<R extends StoryRule>(candidate: StoryClassCandidate, rules: readonly R[], now: Date) {
  if (candidate.capacity <= 0 || candidate.booked >= candidate.capacity) return null
  let best: { rule: R; checkFrom: Date } | null = null
  for (const rule of rules) {
    if (!rule.isActive || !ruleCoversClass(rule, candidate)) continue
    if (!isBelowFill(candidate.booked, candidate.capacity, rule.fillBelowPercent)) continue
    const checkFrom = new Date(candidate.startTime.getTime() - rule.hoursBefore * 60 * 60 * 1000)
    if (checkFrom.getTime() <= now.getTime()) continue
    if (candidate.startTime.getTime() - checkFrom.getTime() < MIN_MINUTES_BEFORE_START * 60000) continue
    if (!best || checkFrom.getTime() < best.checkFrom.getTime()) best = { rule, checkFrom }
  }
  return best
}

export function describeHoursUntil(startTime: Date, now: Date) {
  const minutes = Math.max(0, Math.round((startTime.getTime() - now.getTime()) / 60000))
  if (minutes < 120) return `${minutes} minutes`
  const hours = Math.round(minutes / 60)
  return `${hours} hours`
}

/** The plain-words line saved with every one-class story: what the class looked like and which rule posted it. */
export function describeStoryReason(params: {
  className: string
  booked: number
  capacity: number
  startTime: Date
  now: Date
  rule: Pick<StoryRule, "name" | "fillBelowPercent" | "hoursBefore">
}) {
  const places = params.capacity === 1 ? "place" : "places"
  return (
    `${params.className} had ${params.booked} of ${params.capacity} ${places} booked ` +
    `(${fillPercent(params.booked, params.capacity)}%) ${describeHoursUntil(params.startTime, params.now)} before it started. ` +
    `Rule "${params.rule.name}" posts for classes under ${params.rule.fillBelowPercent}% full ` +
    `in the ${params.rule.hoursBefore} hours before they start.`
  )
}

export type StoryReasonClass = {
  className: string
  booked: number
  capacity: number
  startTime: Date
  dateLabel: string
  timeLabel: string
  rule?: Pick<StoryRule, "name" | "fillBelowPercent" | "hoursBefore">
}

function reasonClassLine(item: StoryReasonClass) {
  return `${item.className} ${item.dateLabel} at ${item.timeLabel} (${item.booked} of ${item.capacity} booked, ${fillPercent(item.booked, item.capacity)}%)`
}

/** The line saved with a story the rules put several classes into. */
export function describeGroupStoryReason(classes: readonly StoryReasonClass[]) {
  const ruleNames = [...new Set(classes.map((item) => item.rule?.name).filter((name): name is string => Boolean(name)))]
  const rules = classes.map((item) => item.rule).filter((rule): rule is NonNullable<StoryReasonClass["rule"]> => Boolean(rule))
  const ruleText =
    rules.length > 0 && ruleNames.length === 1
      ? `Rule "${rules[0].name}" posts for classes under ${rules[0].fillBelowPercent}% full in the ${rules[0].hoursBefore} hours before they start.`
      : `Rules: ${ruleNames.map((name) => `"${name}"`).join(", ")}.`
  return `${classes.length} quiet classes shared one story: ${classes.map(reasonClassLine).join("; ")}. ${ruleText}`
}

/** The line saved with a story the owner posted from the tab. */
export function describeOwnerStoryReason(classes: readonly StoryReasonClass[], ownerName: string | null) {
  const who = ownerName?.trim() ? ownerName.trim() : "the owner"
  const what = classes.length === 1 ? "1 class" : `${classes.length} classes`
  return `Picked by ${who}: ${what}, ${classes.map(reasonClassLine).join("; ")}.`
}

// Short link codes: lower case, no look-alike characters (0/o, 1/l/i), so people can type them.
const SHORT_CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
export const SHORT_CODE_LENGTH = 6

export function generateStoryShortCode(pick: (max: number) => number = (max) => randomInt(max)) {
  let code = ""
  for (let index = 0; index < SHORT_CODE_LENGTH; index += 1) code += SHORT_CODE_ALPHABET[pick(SHORT_CODE_ALPHABET.length)]
  return code
}

export function normalizeStoryShortCode(value: unknown) {
  if (typeof value !== "string") return null
  const code = value.trim().toLowerCase()
  return new RegExp(`^[${SHORT_CODE_ALPHABET}]{${SHORT_CODE_LENGTH}}$`).test(code) ? code : null
}

/** "https://www.thecurrent.app" -> "thecurrent.app/s/k7q2mx": what is printed on the story. */
export function printedShortLink(baseUrl: string, code: string) {
  let host = "thecurrent.app"
  try {
    host = new URL(baseUrl).host
  } catch {
    // keep the default
  }
  return `${host.replace(/^www\./, "")}/s/${code}`
}

export function storyCallToActionCopy(callToAction: StoryCallToAction, printedLink: string) {
  if (callToAction === "BIO") return { lead: "Book through the link in our bio", link: null, linkLead: null }
  if (callToAction === "LINK") return { lead: "Book your spot", link: printedLink, linkLead: null }
  return { lead: "Reply to this story to book", link: printedLink, linkLead: "or go to" }
}

/** The DM sent to someone who replies to an auto story. */
export function storyReplyMessage(params: { className: string; dateLabel: string; timeLabel: string; bookingUrl: string }) {
  return `Thanks for replying! Here's the link to book ${params.className} on ${params.dateLabel} at ${params.timeLabel}:\n${params.bookingUrl}`
}

/**
 * The DM for a story with several classes: each class that has not started yet, with its own link.
 * When they have all started, the timetable instead. Instagram allows 1,000 characters; four classes
 * use about half of that.
 */
export function storyGroupReplyMessage(params: {
  classes: readonly { className: string; dateLabel: string; timeLabel: string; bookingUrl: string; startTime: Date }[]
  timetableUrl: string
  now: Date
}) {
  const ahead = params.classes.filter((item) => item.startTime.getTime() > params.now.getTime())
  if (ahead.length === 0) return `Thanks for replying! Those classes have started, but here's our timetable:\n${params.timetableUrl}`
  if (ahead.length === 1) return storyReplyMessage(ahead[0])
  const lines = ahead.map((item) => `${item.className}, ${item.dateLabel} at ${item.timeLabel}:\n${item.bookingUrl}`)
  return `Thanks for replying! Here are the links to book:\n\n${lines.join("\n\n")}`
}

/** "2" in /s/k7q2mx/2, the story's second class (the DM links). */
export function parseStoryClassPosition(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]$/.test(value)) return null
  const position = Number(value)
  return position <= STORY_LIMITS.classesPerStory.max ? position : null
}

export function usesUsDateStyle(country: string | null | undefined) {
  const value = String(country || "").toUpperCase()
  return value === "US" || value === "CA"
}

/** "Tuesday 30 September" (or "Tuesday, September 30" for US studios). Always the real date: a story stays up for a day. */
export function storyDateLabel(start: Date, timeZone: string, usStyle = false) {
  return start.toLocaleDateString(usStyle ? "en-US" : "en-GB", { timeZone, weekday: "long", day: "numeric", month: "long" })
}

/** "Tue 27 Oct" (or "Tue, Oct 27"): the shorter date for a row on a story with several classes. */
export function storyShortDateLabel(start: Date, timeZone: string, usStyle = false) {
  return start.toLocaleDateString(usStyle ? "en-US" : "en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" })
}

/** "7pm", "7:30pm". */
export function storyTimeLabel(start: Date, timeZone: string) {
  const [hourText, minuteText] = getDatePartsInTimeZone(start, timeZone).time.split(":")
  const hour24 = Number(hourText)
  const suffix = hour24 >= 12 ? "pm" : "am"
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return minuteText === "00" ? `${hour12}${suffix}` : `${hour12}:${minuteText}${suffix}`
}

export function spotsLeftLabel(spotsLeft: number) {
  return spotsLeft === 1 ? "1 spot left" : `${spotsLeft} spots left`
}

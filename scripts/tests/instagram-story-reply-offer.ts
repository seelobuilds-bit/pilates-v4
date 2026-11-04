import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import type { StoryDesignClass } from "../../src/lib/instagram-stories/design"
import {
  INSTAGRAM_DM_MAX_LENGTH,
  STORY_OFFER_CUTOFF_MINUTES,
  chooseStoryAlternatives,
  storyAlternativesReplyMessage,
  storyClassAsNow,
  storyClassState,
  storyClassStateLabel,
  storyUnavailableReason,
  type StoryAlternativeCandidate,
  type StoryClassStatus,
} from "../../src/lib/instagram-stories/reply-offer"

// "Reply to book" never sends a link to a class that is full, finished, cancelled or hidden, and
// suggests other classes with space instead. Run: pnpm test:instagram-story-replies

const root = process.cwd()
const read = (file: string) => readFileSync(path.join(root, file), "utf8")
let checks = 0
const check = (name: string, fn: () => void) => {
  try {
    fn()
    checks += 1
  } catch (error) {
    console.error(`FAIL: ${name}`)
    throw error
  }
}

const TZ = "Europe/Dublin"
// Tuesday 10 November 2026, 10:00 in Dublin (same as UTC in November).
const now = new Date("2026-11-10T10:00:00Z")
const visible = { hiddenClassTypeIds: [], hiddenTeacherIds: [] }
const at = (iso: string) => new Date(iso)
const minutesFromNow = (minutes: number) => new Date(now.getTime() + minutes * 60000)

const session = (overrides: Partial<StoryClassStatus> = {}): StoryClassStatus => ({
  startTime: at("2026-11-10T18:00:00Z"),
  capacity: 10,
  booked: 4,
  cancelled: false,
  classTypeId: "reformer",
  teacherId: "anna",
  ...overrides,
})

// ---- Is a story's class still bookable? ---------------------------------------------------------
check("a class with places, well before its start, is open", () => {
  assert.equal(storyClassState(session(), visible, now), "open")
  assert.equal(storyClassStateLabel("open", 6), "6 spots left")
})

check("a full class is not offered (every place-holding booking counts, so booked = capacity is full)", () => {
  assert.equal(storyClassState(session({ booked: 10 }), visible, now), "full")
  assert.equal(storyClassState(session({ booked: 11 }), visible, now), "full", "overbooked is still full")
  assert.equal(storyClassState(session({ booked: 9 }), visible, now), "open", "one place left is open")
  assert.equal(storyClassStateLabel("full", 0), "Full")
})

check("a class that has started or finished is not offered", () => {
  assert.equal(storyClassState(session({ startTime: minutesFromNow(0) }), visible, now), "finished")
  assert.equal(storyClassState(session({ startTime: minutesFromNow(-90) }), visible, now), "finished")
  assert.equal(storyClassStateLabel("finished", 4), "Finished")
})

check(`booking stops ${STORY_OFFER_CUTOFF_MINUTES} minutes before the start`, () => {
  assert.equal(storyClassState(session({ startTime: minutesFromNow(STORY_OFFER_CUTOFF_MINUTES - 1) }), visible, now), "closed")
  assert.equal(storyClassState(session({ startTime: minutesFromNow(STORY_OFFER_CUTOFF_MINUTES) }), visible, now), "open")
  assert.equal(storyClassStateLabel("closed", 4), "Booking closed")
})

check("cancelled, removed and hidden classes are not offered", () => {
  assert.equal(storyClassState(session({ cancelled: true }), visible, now), "cancelled")
  assert.equal(storyClassState(session({ capacity: 0, booked: 0 }), visible, now), "cancelled", "a cancelled class keeps capacity 0")
  assert.equal(storyClassState(null, visible, now), "unavailable", "removed from the timetable")
  assert.equal(storyClassState(session(), { hiddenClassTypeIds: ["reformer"], hiddenTeacherIds: [] }, now), "unavailable", "class type now hidden")
  assert.equal(storyClassState(session(), { hiddenClassTypeIds: [], hiddenTeacherIds: ["anna"] }, now), "unavailable", "teacher now hidden")
  assert.equal(storyClassStateLabel("cancelled", 0), "Cancelled")
  assert.equal(storyClassStateLabel("unavailable", 0), "Not available")
})

check("why nothing can be booked: full, finished, or a mix", () => {
  assert.equal(storyUnavailableReason(["full"]), "full")
  assert.equal(storyUnavailableReason(["full", "full"]), "full")
  assert.equal(storyUnavailableReason(["finished", "closed"]), "finished")
  assert.equal(storyUnavailableReason(["full", "finished"]), "unavailable")
  assert.equal(storyUnavailableReason(["cancelled"]), "unavailable")
})

// ---- Other classes to suggest ------------------------------------------------------------------
type Candidate = StoryAlternativeCandidate & { name: string }
const candidate = (id: string, overrides: Partial<Candidate> = {}): Candidate => ({
  id,
  name: id,
  startTime: at("2026-11-11T18:00:00Z"),
  capacity: 10,
  booked: 2,
  classTypeId: "barre",
  teacherId: "ben",
  timeZone: TZ,
  ...overrides,
})
// The story's class: Reformer with Anna, Tuesday 6pm (full).
const target = { classTypeId: "reformer", teacherId: "anna", startTime: at("2026-11-10T18:00:00Z"), timeZone: TZ }
const wideWindow = { maxAdvanceBookingDays: 30, bookingStartDate: null }
const pick = (candidates: Candidate[], extra: Partial<Parameters<typeof chooseStoryAlternatives>[0]> = {}) =>
  chooseStoryAlternatives({ targets: [target], candidates, excludeIds: ["story-class"], visibility: visible, bookingWindow: wideWindow, now, ...extra }).map((item) => item.id)

check("suggestions prefer the same class type, then the same teacher, then a similar time of day", () => {
  const candidates = [
    candidate("other-morning-soon", { startTime: at("2026-11-10T12:00:00Z") }),
    candidate("other-evening", { startTime: at("2026-11-12T17:30:00Z") }),
    candidate("anna-barre-morning", { teacherId: "anna", startTime: at("2026-11-11T07:00:00Z") }),
    candidate("reformer-later", { classTypeId: "reformer", startTime: at("2026-11-15T09:00:00Z") }),
    candidate("reformer-sooner", { classTypeId: "reformer", startTime: at("2026-11-13T09:00:00Z") }),
    candidate("reformer-anna", { classTypeId: "reformer", teacherId: "anna", startTime: at("2026-11-16T07:00:00Z") }),
  ]
  assert.deepEqual(pick(candidates), ["reformer-anna", "reformer-sooner", "reformer-later"], "same type first; within it the same teacher, then the soonest")
  assert.deepEqual(
    pick(candidates.filter((item) => !item.id.startsWith("reformer"))),
    ["anna-barre-morning", "other-evening", "other-morning-soon"],
    "then the same teacher, then a similar time (5:30pm is near 6pm; noon is not) even if later"
  )
  const sameTypeTimes = [
    candidate("reformer-morning-soon", { classTypeId: "reformer", startTime: at("2026-11-11T07:00:00Z") }),
    candidate("reformer-evening-later", { classTypeId: "reformer", startTime: at("2026-11-14T19:30:00Z") }),
  ]
  assert.deepEqual(pick(sameTypeTimes), ["reformer-evening-later", "reformer-morning-soon"], "a similar time beats the soonest within the same type")
})

check("suggestions are at most three, with space, within the next 7 days, never the story's own class", () => {
  const candidates = [
    candidate("story-class", { classTypeId: "reformer" }),
    candidate("full", { classTypeId: "reformer", booked: 10 }),
    candidate("cancelled", { classTypeId: "reformer", capacity: 0, booked: 0 }),
    candidate("too-soon", { classTypeId: "reformer", startTime: minutesFromNow(STORY_OFFER_CUTOFF_MINUTES - 1) }),
    candidate("past", { classTypeId: "reformer", startTime: minutesFromNow(-60) }),
    candidate("eight-days", { classTypeId: "reformer", startTime: at("2026-11-18T18:00:00Z") }),
    candidate("a"),
    candidate("b", { startTime: at("2026-11-12T18:00:00Z") }),
    candidate("c", { startTime: at("2026-11-13T18:00:00Z") }),
    candidate("d", { startTime: at("2026-11-14T18:00:00Z") }),
  ]
  assert.deepEqual(pick(candidates), ["a", "b", "c"])
  assert.deepEqual(pick(candidates, { limit: 2 }), ["a", "b"])
})

check("suggestions never include hidden class types, hidden events or hidden teachers", () => {
  const candidates = [
    candidate("hidden-type", { classTypeId: "private-event" }),
    candidate("hidden-teacher", { teacherId: "secret" }),
    candidate("shown", { startTime: at("2026-11-12T18:00:00Z") }),
  ]
  assert.deepEqual(pick(candidates, { visibility: { hiddenClassTypeIds: ["private-event"], hiddenTeacherIds: ["secret"] } }), ["shown"])
})

check("suggestions stay inside the studio's normal booking window (days ahead and 'bookings open from')", () => {
  const candidates = [
    candidate("today", { startTime: at("2026-11-10T18:00:00Z") }),
    candidate("tomorrow", { startTime: at("2026-11-11T18:00:00Z") }),
    candidate("in-two-days", { startTime: at("2026-11-12T18:00:00Z") }),
    candidate("in-five-days", { startTime: at("2026-11-15T18:00:00Z") }),
  ]
  // A 2-day window is today and tomorrow (the same rule the timetable and checkout use).
  assert.deepEqual(pick(candidates, { bookingWindow: { maxAdvanceBookingDays: 2, bookingStartDate: null } }), ["today", "tomorrow"])
  assert.deepEqual(pick(candidates, { bookingWindow: { maxAdvanceBookingDays: 1, bookingStartDate: null } }), ["today"])
  // Bookings open from 12 Nov for 3 days: 12-14 Nov only.
  assert.deepEqual(pick(candidates, { bookingWindow: { maxAdvanceBookingDays: 3, bookingStartDate: "2026-11-12" } }), ["in-two-days"])
  // A window longer than a week is still capped at 7 days.
  assert.deepEqual(pick([...candidates, candidate("in-eight-days", { startTime: at("2026-11-18T18:00:00Z") })], { limit: 9 }), ["today", "tomorrow", "in-two-days", "in-five-days"])
})

// ---- A class moved after the story went up --------------------------------------------------------
// Saved on the story for 9am today (already started by 10am), then moved by the studio to 6pm.
const savedAtNine: StoryDesignClass = {
  classSessionId: "story-class",
  className: "Reformer Flow",
  dateLabel: "Tuesday 10 November",
  shortDateLabel: "Tue 10 Nov",
  timeLabel: "9am",
  startTime: "2026-11-10T09:00:00.000Z",
  teacherName: "Anna",
  locationName: null,
  spotsLeft: 6,
  spotsLabel: "6 spots left",
}

check("a class the studio moved is judged, described and linked by its live start time", () => {
  const moved = storyClassAsNow(savedAtNine, { startTime: at("2026-11-10T18:00:00Z"), timeZone: TZ }, false)
  assert.equal(moved.startTime, "2026-11-10T18:00:00.000Z")
  assert.equal(moved.timeLabel, "6pm", "the DM and story page say the time it is now")
  assert.equal(moved.dateLabel, "Tuesday 10 November")
  assert.equal(moved.className, "Reformer Flow", "everything else stays as on the story")
  assert.equal(storyClassState(session({ startTime: at("2026-11-10T18:00:00Z") }), visible, now), "open", "not 'finished' by the old 9am")

  const nextDay = storyClassAsNow(savedAtNine, { startTime: at("2026-11-12T19:30:00Z"), timeZone: TZ }, false)
  assert.deepEqual([nextDay.dateLabel, nextDay.shortDateLabel, nextDay.timeLabel], ["Thursday 12 November", "Thu 12 Nov", "7:30pm"])
  const us = storyClassAsNow(savedAtNine, { startTime: at("2026-11-12T19:30:00Z"), timeZone: "America/New_York" }, true)
  assert.deepEqual([us.dateLabel, us.shortDateLabel, us.timeLabel], ["Thursday, November 12", "Thu, Nov 12", "2:30pm"], "the class's own time zone and date style")

  // Moved earlier: the old time is still ahead, but the class has started.
  assert.equal(storyClassAsNow({ ...savedAtNine, startTime: "2026-11-10T18:00:00.000Z" }, { startTime: minutesFromNow(-5), timeZone: TZ }, false).timeLabel, "9:55am")
  assert.equal(storyClassState(session({ startTime: minutesFromNow(-5) }), visible, now), "finished")

  assert.equal(storyClassAsNow(savedAtNine, { startTime: at("2026-11-10T09:00:00Z"), timeZone: TZ }, false), savedAtNine, "not moved: unchanged")
  assert.equal(storyClassAsNow(savedAtNine, null, false), savedAtNine, "removed from the timetable: the saved details")
})

check("the story page, both short links and the DM use the live start time, not the saved one", () => {
  const availability = read("src/lib/instagram-stories/story-availability.ts")
  assert.match(availability, /storyClassAsNow\(/)
  assert.match(availability, /startTime: session\?\.startTime \?\? new Date\(savedClass\.startTime\)/, "the live start time is passed on")
  const page = read("src/app/(booking)/[subdomain]/story/[code]/page.tsx")
  assert.match(page, /startTime: item\.startTime, now/, "the Book button uses the live time")
  assert.doesNotMatch(page, /saved\.startTime|post\.classStartTime/)
  assert.match(read("src/app/s/[code]/route.ts"), /startTime: live\?\.startTime \?\? story\.post\.classStartTime/)
  assert.match(read("src/app/s/[code]/[position]/route.ts"), /const startTime = live\?\.startTime \?\?/)
  const replies = read("src/lib/instagram-stories/replies.ts")
  assert.match(replies, /startTime: item\.startTime,/)
  assert.doesNotMatch(replies, /item\.saved\.startTime/)
})

check("nothing bookable in the next 7 days means no suggestions", () => {
  assert.deepEqual(pick([candidate("full", { booked: 10 }), candidate("eight-days", { startTime: at("2026-11-18T18:00:00Z") })]), [])
  assert.deepEqual(pick([]), [])
})

// ---- The DM -------------------------------------------------------------------------------------
const timetableUrl = "https://www.thecurrent.app/reformed/book"
const line = (className: string, dateLabel: string, timeLabel: string, teacherName: string | null, id: string) => ({
  className,
  dateLabel,
  timeLabel,
  teacherName,
  bookingUrl: `https://www.thecurrent.app/reformed/book?classSessionId=${id}&link=abcdefghijklmnopqrstuvwxyz012345&utm_source=instagram&utm_medium=story&utm_campaign=auto-story`,
})

check("a full class: sorry, these have space, each with its own link, then the timetable", () => {
  const message = storyAlternativesReplyMessage({
    reason: "full",
    classCount: 1,
    alternatives: [line("Reformer Flow", "Thu 12 Nov", "6pm", "Anna", "c1"), line("Reformer Flow", "Fri 13 Nov", "7pm", null, "c2")],
    timetableUrl,
  })
  assert.equal(
    message,
    "Sorry, that class is now full! These have space:\n\n" +
      "Reformer Flow, Thu 12 Nov at 6pm with Anna:\nhttps://www.thecurrent.app/reformed/book?classSessionId=c1&link=abcdefghijklmnopqrstuvwxyz012345&utm_source=instagram&utm_medium=story&utm_campaign=auto-story\n\n" +
      "Reformer Flow, Fri 13 Nov at 7pm:\nhttps://www.thecurrent.app/reformed/book?classSessionId=c2&link=abcdefghijklmnopqrstuvwxyz012345&utm_source=instagram&utm_medium=story&utm_campaign=auto-story\n\n" +
      "Or see the full timetable:\nhttps://www.thecurrent.app/reformed/book"
  )
  assert.match(storyAlternativesReplyMessage({ reason: "full", classCount: 1, alternatives: [line("Barre", "Thu 12 Nov", "6pm", null, "c1")], timetableUrl }), /^Sorry, that class is now full! This one has space:/)
})

check("several classes, finished or mixed, get the right first words", () => {
  const alternatives = [line("Barre", "Thu 12 Nov", "6pm", null, "c1")]
  assert.match(storyAlternativesReplyMessage({ reason: "full", classCount: 3, alternatives, timetableUrl }), /^Sorry, those classes are now full!/)
  assert.match(storyAlternativesReplyMessage({ reason: "finished", classCount: 1, alternatives, timetableUrl }), /^Sorry, booking has closed for that class!/)
  assert.match(storyAlternativesReplyMessage({ reason: "unavailable", classCount: 2, alternatives, timetableUrl }), /^Sorry, those classes can't be booked any more!/)
})

check("nothing else has space: the timetable link only", () => {
  assert.equal(
    storyAlternativesReplyMessage({ reason: "full", classCount: 1, alternatives: [], timetableUrl }),
    "Sorry, that class is now full! Here's our timetable to find another class:\nhttps://www.thecurrent.app/reformed/book"
  )
})

check("the DM stays inside Instagram's 1,000 characters, dropping suggestions from the end if it must", () => {
  const long = "Reformer Sculpt & Stretch Plus Advanced Level"
  const three = [1, 2, 3].map((n) => line(long, "Thu 12 Nov", "6:30pm", "Annabelle", `cmhxxxxxxxxxxxxxxxxxxxxx${n}`))
  const message = storyAlternativesReplyMessage({ reason: "full", classCount: 4, alternatives: three, timetableUrl })
  assert.ok(message.length <= INSTAGRAM_DM_MAX_LENGTH, `${message.length} characters`)
  assert.equal((message.match(/classSessionId=/g) || []).length, 3, "three real-length suggestions fit")
  const huge = [1, 2, 3].map((n) => ({ ...line("x".repeat(300), "Thu 12 Nov", "6pm", null, `c${n}`) }))
  const trimmed = storyAlternativesReplyMessage({ reason: "full", classCount: 1, alternatives: huge, timetableUrl })
  assert.ok(trimmed.length <= INSTAGRAM_DM_MAX_LENGTH)
  assert.ok((trimmed.match(/classSessionId=/g) || []).length < 3)
})

// ---- Wiring --------------------------------------------------------------------------------------
check("the DM, both short links and the story page all use the same live check", () => {
  const replies = read("src/lib/instagram-stories/replies.ts")
  assert.match(replies, /loadStoryAvailability\(\{ post, baseUrl, now \}\)/)
  assert.match(replies, /item\.state === "open"/)
  assert.match(replies, /storyAlternativesReplyMessage\(/)
  assert.match(replies, /instagramStoryReply\.create/, "one answer per person per story is kept")
  assert.match(replies, /classSessionIds: true/)
  for (const file of ["src/app/s/[code]/route.ts", "src/app/s/[code]/[position]/route.ts"]) {
    const source = read(file)
    assert.match(source, /loadStoryAvailability\(/, file)
    assert.match(source, /storyPagePath\(/, file)
  }
  const page = read("src/app/(booking)/[subdomain]/story/[code]/page.tsx")
  assert.match(page, /loadStoryAvailability\(/)
  assert.match(page, /availability\.alternatives/)
  const availability = read("src/lib/instagram-stories/story-availability.ts")
  assert.match(availability, /PLACE_HOLDING_BOOKING_STATUSES/, "places counted like every other full check")
  assert.match(availability, /loadStoryClasses\(studio/, "suggestions come from the stories' own eligible classes")
  assert.match(availability, /getMaxAdvanceBookingDays\(appConfig\?\.bookingFlowConfig\)[\s\S]*getBookingStartDate\(appConfig\?\.bookingFlowConfig\)[\s\S]*bookingWindow, now/, "suggestions use the studio's normal booking window")
  assert.match(read("src/lib/instagram-stories/runner.ts"), /teacherId: session\.teacherId/)
  assert.match(read("package.json"), /"test:instagram-story-replies"/)
  assert.match(read(".github/workflows/ci.yml"), /pnpm test:instagram-story-replies/)
})

console.log(`PASS: ${checks} story reply checks (full, finished, cut-off, cancelled, hidden, suggestions order, timetable only, DM length, wiring)`)

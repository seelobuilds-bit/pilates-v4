import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import sharp from "sharp"
import {
  buildStoryColors,
  buildStoryDesign,
  buildStoryFonts,
  classNameFontSize,
  contrastRatio,
  googleFamilyForFontKey,
  storyDesignClasses,
  type StoryDesign,
} from "../../src/lib/instagram-stories/design"
import { describeGraphFailure, resolveStoryTransportMode } from "../../src/lib/instagram-stories/graph"
import {
  buildStoryClassLinkUrl,
  buildStoryImageUrl,
  buildStoryShortLinkUrl,
  buildStudioTimetableUrl,
  signStoryImage,
  verifyStoryImageSignature,
} from "../../src/lib/instagram-stories/links"
import {
  MIN_MINUTES_BEFORE_START,
  STORY_DEFAULT_RULE,
  STORY_DEFAULT_SETTINGS,
  StoryInputError,
  describeGroupStoryReason,
  describeOwnerStoryReason,
  describeStoryReason,
  generateStoryShortCode,
  isBelowFill,
  isInQuietHours,
  matchStoryRule,
  normalizeStoryShortCode,
  parseStoryClassPosition,
  parseStoryPickInput,
  parseStoryRulesInput,
  parseStorySettingsInput,
  planStoryRun,
  printedShortLink,
  quietHoursEndAfter,
  spotsLeftLabel,
  storyCallToActionCopy,
  storyDateLabel,
  storyGroupReplyMessage,
  storyPostClassIds,
  storyReplyMessage,
  storyShortDateLabel,
  storyTimeLabel,
  studioDayStartUtc,
  type StoryClassCandidate,
  type StoryRule,
} from "../../src/lib/instagram-stories/logic"
import { STORY_HEIGHT, STORY_WIDTH, buildStoryElement, renderStoryJpeg } from "../../src/lib/instagram-stories/render"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"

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

// ---- Owner input -------------------------------------------------------------------------------
check("settings parse and defaults", () => {
  const parsed = parseStorySettingsInput({ ...STORY_DEFAULT_SETTINGS, isActive: true, maxPerDay: "3", headline: "  Join   us  " })
  assert.equal(parsed.isActive, true)
  assert.equal(parsed.maxPerDay, 3)
  assert.equal(parsed.headline, "Join us")
  assert.equal(parseStorySettingsInput({ ...STORY_DEFAULT_SETTINGS, headline: "" }).headline, "Spaces available")
  assert.equal(parseStorySettingsInput({ ...STORY_DEFAULT_SETTINGS, isActive: "yes" }).isActive, false, "only a real true switches stories on")
  for (const bad of [
    { maxPerDay: 0 },
    { maxPerDay: 6 },
    { maxPerDay: 2.5 },
    { quietStart: "9pm" },
    { quietEnd: "24:00" },
    { callToAction: "STICKER" },
    { design: "NEON" },
    { headline: "x".repeat(33) },
  ]) {
    assert.throws(() => parseStorySettingsInput({ ...STORY_DEFAULT_SETTINGS, ...bad }), StoryInputError, JSON.stringify(bad))
  }
  assert.throws(() => parseStorySettingsInput(null), StoryInputError)
})

check("classes in each story: default one, up to four", () => {
  assert.equal(STORY_DEFAULT_SETTINGS.classesPerStory, 1)
  const { classesPerStory: _omit, ...withoutSetting } = STORY_DEFAULT_SETTINGS
  assert.equal(parseStorySettingsInput(withoutSetting).classesPerStory, 1, "older screens that don't send it keep one class per story")
  assert.equal(parseStorySettingsInput({ ...STORY_DEFAULT_SETTINGS, classesPerStory: "3" }).classesPerStory, 3)
  for (const bad of [0, 5, 2.5, "lots"]) {
    assert.throws(() => parseStorySettingsInput({ ...STORY_DEFAULT_SETTINGS, classesPerStory: bad }), StoryInputError, String(bad))
  }
})

check("the classes the owner ticks", () => {
  assert.deepEqual(parseStoryPickInput({ classSessionIds: ["c1", "c2"] }), { classSessionIds: ["c1", "c2"] })
  assert.throws(() => parseStoryPickInput({ classSessionIds: [] }), StoryInputError, "at least one")
  assert.throws(() => parseStoryPickInput({ classSessionIds: ["a", "b", "c", "d", "e"] }), StoryInputError, "four at most")
  assert.throws(() => parseStoryPickInput({ classSessionIds: ["c1", "c1"] }), StoryInputError, "no repeats")
  assert.throws(() => parseStoryPickInput({ classSessionIds: ["c 1"] }), StoryInputError, "ids only")
  assert.throws(() => parseStoryPickInput({ classSessionIds: [7] }), StoryInputError)
  assert.throws(() => parseStoryPickInput(null), StoryInputError)
})

check("rules parse, limits and clean-up", () => {
  const [rule] = parseStoryRulesInput([{ id: "rule_1", name: "  Quiet   evening ", fillBelowPercent: "40", hoursBefore: 24, classTypeIds: ["a", "a", 7, "b c"], locationIds: [] }])
  assert.deepEqual(rule, { id: "rule_1", name: "Quiet evening", isActive: true, fillBelowPercent: 40, hoursBefore: 24, classTypeIds: ["a"], locationIds: [] })
  assert.equal(parseStoryRulesInput([{ ...STORY_DEFAULT_RULE, isActive: false }])[0].isActive, false)
  assert.equal(parseStoryRulesInput([{ ...STORY_DEFAULT_RULE, name: "" }])[0].name, "Rule 1")
  assert.throws(() => parseStoryRulesInput([{ ...STORY_DEFAULT_RULE, fillBelowPercent: 100 }]), StoryInputError)
  assert.throws(() => parseStoryRulesInput([{ ...STORY_DEFAULT_RULE, fillBelowPercent: 4 }]), StoryInputError)
  assert.throws(() => parseStoryRulesInput([{ ...STORY_DEFAULT_RULE, hoursBefore: 1 }]), StoryInputError)
  assert.throws(() => parseStoryRulesInput([{ ...STORY_DEFAULT_RULE, hoursBefore: 73 }]), StoryInputError)
  assert.throws(() => parseStoryRulesInput(new Array(6).fill(STORY_DEFAULT_RULE)), StoryInputError)
  assert.throws(() => parseStoryRulesInput("rules"), StoryInputError)
})

// ---- Time: quiet hours and the studio's day ------------------------------------------------------
check("quiet hours in the studio's own time", () => {
  // 30 Sep 2026: London and Dublin are on summer time (UTC+1).
  assert.equal(isInQuietHours(new Date("2026-09-30T21:30:00Z"), "Europe/London", "21:00", "08:00"), true, "22:30 local")
  assert.equal(isInQuietHours(new Date("2026-09-30T06:30:00Z"), "Europe/London", "21:00", "08:00"), true, "07:30 local")
  assert.equal(isInQuietHours(new Date("2026-09-30T07:00:00Z"), "Europe/London", "21:00", "08:00"), false, "08:00 local is the end")
  assert.equal(isInQuietHours(new Date("2026-09-30T11:00:00Z"), "Europe/London", "21:00", "08:00"), false, "noon")
  assert.equal(isInQuietHours(new Date("2026-09-30T20:30:00Z"), "UTC", "21:00", "08:00"), false, "the same moment in UTC is 20:30")
  assert.equal(isInQuietHours(new Date("2026-09-30T12:30:00Z"), "Europe/Dublin", "13:00", "14:00"), true, "a lunch break")
  assert.equal(isInQuietHours(new Date("2026-09-30T12:30:00Z"), "Europe/Dublin", "09:00", "09:00"), false, "same time = none")
  // Winter time (UTC+0) after the clocks go back on 25 Oct 2026.
  assert.equal(isInQuietHours(new Date("2026-11-02T21:30:00Z"), "Europe/London", "21:00", "08:00"), true)
  assert.equal(isInQuietHours(new Date("2026-11-02T20:30:00Z"), "Europe/London", "21:00", "08:00"), false)
  assert.equal(quietHoursEndAfter(new Date("2026-09-30T21:30:00Z"), "Europe/London", "08:00").toISOString(), "2026-10-01T07:00:00.000Z")
  assert.equal(quietHoursEndAfter(new Date("2026-10-01T05:00:00Z"), "Europe/London", "08:00").toISOString(), "2026-10-01T07:00:00.000Z")
})

check("the stories-a-day limit uses the studio's midnight", () => {
  assert.equal(studioDayStartUtc(new Date("2026-09-30T10:00:00Z"), "Europe/Dublin").toISOString(), "2026-09-29T23:00:00.000Z")
  assert.equal(studioDayStartUtc(new Date("2026-09-29T23:30:00Z"), "Europe/Dublin").toISOString(), "2026-09-29T23:00:00.000Z", "00:30 local is already the new day")
  assert.equal(studioDayStartUtc(new Date("2026-09-30T03:00:00Z"), "America/New_York").toISOString(), "2026-09-29T04:00:00.000Z")
})

// ---- Which class gets a story ----------------------------------------------------------------------
const now = new Date("2026-09-30T09:00:00Z")
const hoursFromNow = (hours: number) => new Date(now.getTime() + hours * 3600000)
const quietRule: StoryRule & { id: string } = { id: "r1", ...STORY_DEFAULT_RULE }
const candidate = (overrides: Partial<StoryClassCandidate> = {}): StoryClassCandidate => ({
  id: "c1",
  startTime: hoursFromNow(10),
  capacity: 10,
  booked: 3,
  classTypeId: "reformer",
  locationId: "main",
  ...overrides,
})

check("rule matching: under the fill level, inside the hours, never full or about to start", () => {
  assert.equal(isBelowFill(3, 10, 40), true)
  assert.equal(isBelowFill(4, 10, 40), false, "exactly 40% is not under 40%")
  assert.equal(isBelowFill(0, 0, 40), false)
  assert.equal(matchStoryRule(candidate(), [quietRule], now)?.id, "r1")
  assert.equal(matchStoryRule(candidate({ booked: 4 }), [quietRule], now), null, "at the fill level")
  assert.equal(matchStoryRule(candidate({ booked: 10 }), [{ ...quietRule, fillBelowPercent: 95 }], now), null, "full")
  assert.equal(matchStoryRule(candidate({ capacity: 0, booked: 0 }), [quietRule], now), null, "cancelled classes keep capacity 0")
  assert.equal(matchStoryRule(candidate({ startTime: hoursFromNow(25) }), [quietRule], now), null, "outside the 24 hours")
  assert.equal(matchStoryRule(candidate({ startTime: hoursFromNow(24) }), [quietRule], now)?.id, "r1", "exactly 24 hours counts")
  assert.equal(matchStoryRule(candidate({ startTime: new Date(now.getTime() + (MIN_MINUTES_BEFORE_START - 1) * 60000) }), [quietRule], now), null, "within the hour")
  assert.equal(matchStoryRule(candidate({ startTime: hoursFromNow(-1) }), [quietRule], now), null, "already started")
  assert.equal(matchStoryRule(candidate(), [{ ...quietRule, isActive: false }], now), null, "rule switched off")
  assert.equal(matchStoryRule(candidate(), [{ ...quietRule, classTypeIds: ["mat"] }], now), null, "other class types only")
  assert.equal(matchStoryRule(candidate(), [{ ...quietRule, classTypeIds: ["reformer"] }], now)?.id, "r1")
  assert.equal(matchStoryRule(candidate(), [{ ...quietRule, locationIds: ["second"] }], now), null, "other locations only")
  const second = { ...quietRule, id: "r2", fillBelowPercent: 60 }
  assert.equal(matchStoryRule(candidate({ booked: 5 }), [quietRule, second], now)?.id, "r2", "any rule that is on")
})

check("the plan: one story a run, soonest first, quiet hours and the daily limit", () => {
  const classes = [
    candidate({ id: "later", startTime: hoursFromNow(20) }),
    candidate({ id: "soon", startTime: hoursFromNow(3) }),
    candidate({ id: "busy", booked: 8 }),
    candidate({ id: "done", startTime: hoursFromNow(5) }),
    candidate({ id: "friday", startTime: hoursFromNow(50) }),
  ]
  const settings = { maxPerDay: 2, quietStart: "21:00", quietEnd: "08:00" }
  const plan = planStoryRun({ now, timeZone: "Europe/London", settings, rules: [quietRule], candidates: classes, postedClassIds: new Set(["done"]), postsToday: 0 })
  assert.deepEqual(
    plan.map((item) => [item.classId, item.decision]),
    [
      ["soon", "post"],
      ["later", "waiting_turn"],
      ["friday", "not_in_window_yet"],
    ]
  )
  assert.equal(plan[2].checkFrom?.toISOString(), hoursFromNow(26).toISOString(), "checked from 24 hours before it starts")

  const limited = planStoryRun({ now, timeZone: "Europe/London", settings, rules: [quietRule], candidates: classes, postedClassIds: new Set(), postsToday: 2 })
  assert.ok(limited.filter((item) => item.decision !== "not_in_window_yet").every((item) => item.decision === "waiting_daily_limit"))

  const night = new Date("2026-09-30T22:00:00Z")
  const quiet = planStoryRun({
    now: night,
    timeZone: "Europe/London",
    settings,
    rules: [quietRule],
    candidates: [candidate({ startTime: new Date(night.getTime() + 10 * 3600000) })],
    postedClassIds: new Set(),
    postsToday: 0,
  })
  assert.deepEqual(quiet.map((item) => item.decision), ["waiting_quiet_hours"])
  const tooEarly = planStoryRun({
    now: night,
    timeZone: "Europe/London",
    settings,
    rules: [quietRule],
    candidates: [candidate({ startTime: new Date(night.getTime() + 8 * 3600000) })],
    postedClassIds: new Set(),
    postsToday: 0,
  })
  assert.deepEqual(tooEarly.map((item) => item.decision), ["misses_quiet_hours"], "a 7am class can't get a story when quiet hours end at 8am")

  // A 6-hour rule on tomorrow's classes: its window opens in quiet hours.
  const sixHours = { ...quietRule, hoursBefore: 6 }
  const morning = planStoryRun({
    now,
    timeZone: "Europe/London",
    settings,
    rules: [sixHours],
    candidates: [
      candidate({ id: "early", startTime: new Date("2026-10-01T06:15:00Z") }),
      candidate({ id: "ten", startTime: new Date("2026-10-01T09:00:00Z") }),
    ],
    postedClassIds: new Set(),
    postsToday: 0,
  })
  assert.deepEqual(morning.map((item) => [item.classId, item.decision]), [["early", "misses_quiet_hours"], ["ten", "not_in_window_yet"]])
  assert.equal(morning[1].checkFrom?.toISOString(), "2026-10-01T07:00:00.000Z", "a 10am class's story can go up when quiet hours end at 8am")
  assert.deepEqual(planStoryRun({ now, timeZone: "UTC", settings, rules: [], candidates: classes, postedClassIds: new Set(), postsToday: 0 }), [])
})

check("grouping: the quiet classes that are due share one story", () => {
  const settings = { maxPerDay: 2, quietStart: "21:00", quietEnd: "08:00", classesPerStory: 3 }
  const classes = [
    candidate({ id: "tonight", startTime: hoursFromNow(10) }),
    candidate({ id: "morning", startTime: hoursFromNow(22) }),
    candidate({ id: "first", startTime: hoursFromNow(2) }),
    candidate({ id: "lunch", startTime: hoursFromNow(14) }),
    candidate({ id: "busy", startTime: hoursFromNow(4), booked: 9 }),
    candidate({ id: "friday", startTime: hoursFromNow(50) }),
  ]
  const plan = planStoryRun({ now, timeZone: "Europe/London", settings, rules: [quietRule], candidates: classes, postedClassIds: new Set(), postsToday: 0 })
  assert.deepEqual(
    plan.map((item) => [item.classId, item.decision, item.storySize ?? null]),
    [
      ["first", "post", 3],
      ["tonight", "post", 3],
      ["lunch", "post", 3],
      ["morning", "waiting_turn", null],
      ["friday", "not_in_window_yet", null],
    ],
    "soonest three in one story; the fourth waits for the next run"
  )
  const lastOfDay = planStoryRun({ now, timeZone: "Europe/London", settings: { ...settings, maxPerDay: 1 }, rules: [quietRule], candidates: classes, postedClassIds: new Set(), postsToday: 0 })
  assert.deepEqual(lastOfDay.filter((item) => item.decision === "post").map((item) => item.classId), ["first", "tonight", "lunch"], "a grouped story uses one of the day's stories")
  assert.equal(lastOfDay.find((item) => item.classId === "morning")?.decision, "waiting_daily_limit")
  const alreadyPosted = planStoryRun({ now, timeZone: "Europe/London", settings, rules: [quietRule], candidates: classes, postedClassIds: new Set(["first", "lunch"]), postsToday: 0 })
  assert.deepEqual(alreadyPosted.filter((item) => item.decision === "post").map((item) => item.classId), ["tonight", "morning"], "classes already on a story are left out")
  const night = new Date("2026-09-30T22:00:00Z")
  const quiet = planStoryRun({
    now: night,
    timeZone: "Europe/London",
    settings,
    rules: [quietRule],
    candidates: [candidate({ id: "x", startTime: new Date(night.getTime() + 12 * 3600000) }), candidate({ id: "y", startTime: new Date(night.getTime() + 14 * 3600000) })],
    postedClassIds: new Set(),
    postsToday: 0,
  })
  assert.deepEqual(quiet.map((item) => item.decision), ["waiting_quiet_hours", "waiting_quiet_hours"], "quiet hours still hold grouped stories")
  const single = planStoryRun({ now, timeZone: "Europe/London", settings: { ...settings, classesPerStory: 1 }, rules: [quietRule], candidates: classes, postedClassIds: new Set(), postsToday: 0 })
  assert.deepEqual(single.filter((item) => item.decision === "post").map((item) => item.classId), ["first"], "one class per story, as before")
  assert.equal(storyPostClassIds({ classSessionId: "a", classSessionIds: [] }).join(), "a", "stories saved before grouping have one class")
  assert.equal(storyPostClassIds({ classSessionId: "a", classSessionIds: ["a", "b"] }).join(), "a,b")
})

check("the reason saved with each story", () => {
  const reason = describeStoryReason({ className: "Reformer Flow", booked: 3, capacity: 12, startTime: hoursFromNow(22), now, rule: { name: "Quiet class", fillBelowPercent: 40, hoursBefore: 24 } })
  assert.equal(reason, 'Reformer Flow had 3 of 12 places booked (25%) 22 hours before it started. Rule "Quiet class" posts for classes under 40% full in the 24 hours before they start.')
  assert.match(describeStoryReason({ className: "Barre", booked: 0, capacity: 1, startTime: new Date(now.getTime() + 75 * 60000), now, rule: quietRule }), /0 of 1 place booked \(0%\) 75 minutes before/)
  const two = [
    { className: "Reformer Flow", booked: 3, capacity: 12, startTime: hoursFromNow(10), dateLabel: "Wednesday 30 September", timeLabel: "7pm", rule: quietRule },
    { className: "Barre", booked: 2, capacity: 10, startTime: hoursFromNow(22), dateLabel: "Thursday 1 October", timeLabel: "7am", rule: quietRule },
  ]
  assert.equal(
    describeGroupStoryReason(two),
    '2 quiet classes shared one story: Reformer Flow Wednesday 30 September at 7pm (3 of 12 booked, 25%); Barre Thursday 1 October at 7am (2 of 10 booked, 20%). Rule "Quiet class" posts for classes under 40% full in the 24 hours before they start.'
  )
  assert.match(describeGroupStoryReason([two[0], { ...two[1], rule: { ...quietRule, name: "Next few days" } }]), /Rules: "Quiet class", "Next few days"\.$/)
  assert.equal(
    describeOwnerStoryReason(two.map(({ rule: _rule, ...item }) => item), "Tommy"),
    "Picked by Tommy: 2 classes, Reformer Flow Wednesday 30 September at 7pm (3 of 12 booked, 25%); Barre Thursday 1 October at 7am (2 of 10 booked, 20%)."
  )
  assert.match(describeOwnerStoryReason([two[0]], null), /^Picked by the owner: 1 class, Reformer Flow/)
})

// ---- What the story says -------------------------------------------------------------------------
check("short links people can type", () => {
  const code = generateStoryShortCode()
  assert.match(code, /^[a-hjkmnp-z2-9]{6}$/)
  assert.equal(normalizeStoryShortCode(` ${code.toUpperCase()} `), code)
  assert.equal(normalizeStoryShortCode("k7q2m0"), null, "0 is never used")
  assert.equal(normalizeStoryShortCode("abc"), null)
  assert.equal(printedShortLink("https://www.thecurrent.app", "k7q2mx"), "thecurrent.app/s/k7q2mx")
  assert.equal(printedShortLink("http://localhost:3100", "k7q2mx"), "localhost:3100/s/k7q2mx")
  assert.equal(buildStoryShortLinkUrl("https://www.thecurrent.app/", "k7q2mx"), "https://www.thecurrent.app/s/k7q2mx")
})

check("the three ways to book", () => {
  assert.deepEqual(storyCallToActionCopy("REPLY", "thecurrent.app/s/k7q2mx"), { lead: "Reply to this story to book", link: "thecurrent.app/s/k7q2mx", linkLead: "or go to" })
  assert.deepEqual(storyCallToActionCopy("LINK", "thecurrent.app/s/k7q2mx"), { lead: "Book your spot", link: "thecurrent.app/s/k7q2mx", linkLead: null })
  assert.deepEqual(storyCallToActionCopy("BIO", "thecurrent.app/s/k7q2mx"), { lead: "Book through the link in our bio", link: null, linkLead: null })
  assert.equal(
    storyReplyMessage({ className: "Reformer Flow", dateLabel: "Wednesday 30 September", timeLabel: "7pm", bookingUrl: "https://www.thecurrent.app/s/k7q2mx" }),
    "Thanks for replying! Here's the link to book Reformer Flow on Wednesday 30 September at 7pm:\nhttps://www.thecurrent.app/s/k7q2mx"
  )
})

check("replies to a story with several classes get a link for each class still ahead", () => {
  const classes = [
    { className: "Reformer Flow", dateLabel: "Tuesday 27 October", timeLabel: "7pm", startTime: new Date("2026-10-27T19:00:00Z"), bookingUrl: "https://www.thecurrent.app/s/k7q2mx/1" },
    { className: "Barre", dateLabel: "Wednesday 28 October", timeLabel: "7am", startTime: new Date("2026-10-28T07:00:00Z"), bookingUrl: "https://www.thecurrent.app/s/k7q2mx/2" },
  ]
  const timetableUrl = "https://www.thecurrent.app/reformed/book"
  assert.equal(
    storyGroupReplyMessage({ classes, timetableUrl, now: new Date("2026-10-27T10:00:00Z") }),
    "Thanks for replying! Here are the links to book:\n\nReformer Flow, Tuesday 27 October at 7pm:\nhttps://www.thecurrent.app/s/k7q2mx/1\n\nBarre, Wednesday 28 October at 7am:\nhttps://www.thecurrent.app/s/k7q2mx/2"
  )
  assert.equal(
    storyGroupReplyMessage({ classes, timetableUrl, now: new Date("2026-10-27T21:00:00Z") }),
    "Thanks for replying! Here's the link to book Barre on Wednesday 28 October at 7am:\nhttps://www.thecurrent.app/s/k7q2mx/2",
    "a class that has started is left out"
  )
  assert.match(storyGroupReplyMessage({ classes, timetableUrl, now: new Date("2026-10-29T10:00:00Z") }), /have started, but here's our timetable:\nhttps:\/\/www\.thecurrent\.app\/reformed\/book$/)
  const four = Array.from({ length: 4 }, (_, index) => ({ ...classes[0], className: "Reformer Sculpt & Stretch Plus", bookingUrl: `https://www.thecurrent.app/s/k7q2mx/${index + 1}` }))
  assert.ok(storyGroupReplyMessage({ classes: four, timetableUrl, now: new Date("2026-10-27T10:00:00Z") }).length < 1000, "inside Instagram's 1,000 characters")
  assert.equal(buildStoryClassLinkUrl("https://www.thecurrent.app/", "k7q2mx", 2), "https://www.thecurrent.app/s/k7q2mx/2")
  assert.equal(buildStudioTimetableUrl("https://www.thecurrent.app", "reformed"), "https://www.thecurrent.app/reformed/book")
  assert.equal(parseStoryClassPosition("2"), 2)
  for (const bad of ["0", "5", "10", "x", "", undefined]) assert.equal(parseStoryClassPosition(bad), null, String(bad))
})

check("dates and times in the class's time zone, always the real date", () => {
  const start = new Date("2026-09-30T18:00:00Z")
  assert.equal(storyDateLabel(start, "Europe/London"), "Wednesday 30 September")
  assert.equal(storyTimeLabel(start, "Europe/London"), "7pm")
  assert.equal(storyTimeLabel(new Date("2026-09-30T06:30:00Z"), "Europe/Dublin"), "7:30am")
  assert.equal(storyTimeLabel(new Date("2026-09-30T11:00:00Z"), "UTC"), "11am")
  assert.equal(storyTimeLabel(new Date("2026-09-30T12:15:00Z"), "UTC"), "12:15pm")
  assert.equal(storyTimeLabel(new Date("2026-09-30T00:00:00Z"), "UTC"), "12am")
  assert.equal(storyDateLabel(start, "America/New_York", true), "Wednesday, September 30")
  assert.equal(storyShortDateLabel(start, "Europe/London"), "Wed 30 Sept")
  assert.equal(storyShortDateLabel(new Date("2026-10-27T19:00:00Z"), "Europe/London"), "Tue 27 Oct")
  assert.equal(storyShortDateLabel(new Date("2026-10-27T19:00:00Z"), "America/New_York", true), "Tue, Oct 27")
  assert.equal(spotsLeftLabel(1), "1 spot left")
  assert.equal(spotsLeftLabel(9), "9 spots left")
})

check("studio colours and fonts", () => {
  const reformedBrand = buildStoryColors("BRAND", { name: "Reformed", primaryColor: "#111111" })
  assert.equal(reformedBrand.background, "#111111")
  assert.equal(reformedBrand.text, "#ffffff")
  const riverflowBrand = buildStoryColors("BRAND", { name: "Riverflow", primaryColor: "#7E8B6A" })
  assert.equal(riverflowBrand.text, "#ffffff", "white stays on a mid sage green")
  const paleBrand = buildStoryColors("BRAND", { name: "Pale", primaryColor: "#f5e6c8" })
  assert.equal(paleBrand.text, "#141414", "dark text on a pale brand colour")
  const light = buildStoryColors("LIGHT", { name: "Reformed", primaryColor: "#111111" })
  assert.ok(contrastRatio(light.text, light.background) >= 7)
  assert.ok(contrastRatio(light.accent, light.background) >= 3)
  const lightYellow = buildStoryColors("LIGHT", { name: "Sunny", primaryColor: "#ffe14d" })
  assert.ok(contrastRatio(lightYellow.accent, lightYellow.background) >= 3, "a pale brand colour is darkened until it reads")
  assert.equal(buildStoryColors("BRAND", { name: "No colour", primaryColor: "not-a-colour" }).background, "#e3120b")
  assert.equal(googleFamilyForFontKey("league-spartan"), "League Spartan")
  assert.equal(googleFamilyForFontKey("sanchez"), "Sanchez")
  assert.equal(googleFamilyForFontKey("instrument-serif"), "Instrument Serif")
  assert.equal(googleFamilyForFontKey("system"), "Inter")
  assert.deepEqual(buildStoryFonts({ name: "X" }), { display: { family: "Instrument Serif", sourceUrl: null }, body: { family: "DM Sans", sourceUrl: null } })
  const custom = buildStoryFonts({ name: "X", typographyConfig: { displayFontFamily: "Brand Sans", displayFontSourceUrl: "https://cdn.example/brand.ttf", bodyFontFamily: "Brand Body", bodyFontSourceUrl: "https://cdn.example/brand.woff2" } })
  assert.deepEqual(custom.display, { family: "Brand Sans", sourceUrl: "https://cdn.example/brand.ttf" })
  assert.equal(custom.body.sourceUrl, null, "woff2 can't be drawn, so the named family is used")
  assert.ok(classNameFontSize("Barre") > classNameFontSize("Reformer Sculpt & Stretch"))
})

check("the design saved with a story", () => {
  const design = buildStoryDesign({
    style: "BRAND",
    callToAction: "REPLY",
    headline: "Spaces available",
    brand: { name: "Riverflow", country: "IE", primaryColor: "#7E8B6A", logoUrl: "https://example.com/logo.png" },
    timeZone: "Europe/Dublin",
    appBaseUrl: "https://www.thecurrent.app",
    shortCode: "k7q2mx",
    classInfo: { name: "  Slow   Flow ", startTime: new Date("2026-09-30T18:30:00Z"), capacity: 14, booked: 4, teacherFirstName: "Aoife", locationName: "Kilkenny", showLocation: false },
  })
  assert.equal(design.className, "Slow Flow")
  assert.equal(design.dateLabel, "Wednesday 30 September")
  assert.equal(design.timeLabel, "7:30pm")
  assert.equal(design.spotsLabel, "10 spots left")
  assert.equal(design.locationName, null, "location only for studios with more than one")
  assert.equal(design.callToAction, "REPLY")
  assert.equal(design.cta.link, "thecurrent.app/s/k7q2mx")
  assert.equal(design.logoUrl, "https://example.com/logo.png")
  assert.equal(design.classes?.length, 1)
})

check("the design saved with a story of several classes", () => {
  const design = buildStoryDesign({
    style: "BRAND",
    callToAction: "REPLY",
    headline: "Spaces available",
    brand: { name: "Reformed", country: "UK", primaryColor: "#111111" },
    timeZone: "Europe/London",
    appBaseUrl: "https://www.thecurrent.app",
    shortCode: "k7q2mx",
    classes: [
      { id: "morning", name: "Reformer Intermediate", startTime: new Date("2026-10-28T07:00:00Z"), capacity: 10, booked: 3, teacherFirstName: "Jo", locationName: "Lisburn", showLocation: true },
      { id: "tonight", name: "Reformer Beginner", startTime: new Date("2026-10-27T19:00:00Z"), capacity: 10, booked: 4, teacherFirstName: "Sarah", locationName: "Belfast", showLocation: true },
      { id: "dublin", name: "Mat", startTime: new Date("2026-10-28T18:00:00Z"), timeZone: "Europe/Dublin", capacity: 8, booked: 8, teacherFirstName: null, locationName: null, showLocation: true },
    ],
  })
  assert.equal(design.version, 2)
  assert.deepEqual(design.classes?.map((item) => item.classSessionId), ["tonight", "morning", "dublin"], "soonest first")
  assert.equal(design.className, "Reformer Beginner", "the single-class fields repeat the first class")
  assert.equal(design.timeLabel, "7pm")
  assert.deepEqual(
    design.classes?.map((item) => [item.shortDateLabel, item.timeLabel, item.spotsLabel, item.locationName]),
    [
      ["Tue 27 Oct", "7pm", "6 spots left", "Belfast"],
      ["Wed 28 Oct", "7am", "7 spots left", "Lisburn"],
      ["Wed 28 Oct", "6pm", "0 spots left", null],
    ]
  )
  const oldDesign = { ...design, version: 1, classes: undefined } as unknown as StoryDesign
  const fallback = storyDesignClasses(oldDesign, { classSessionId: "c1", startTime: new Date("2026-10-27T19:00:00Z") })
  assert.equal(fallback.length, 1)
  assert.equal(fallback[0].classSessionId, "c1")
  assert.equal(fallback[0].startTime, "2026-10-27T19:00:00.000Z")
  assert.throws(() => buildStoryDesign({ style: "BRAND", callToAction: "REPLY", headline: "x", brand: { name: "x" }, timeZone: "UTC", appBaseUrl: "", shortCode: "k7q2mx", classes: [] }))
})

// ---- Instagram ---------------------------------------------------------------------------------------
check("only the production site posts to Instagram", () => {
  assert.equal(resolveStoryTransportMode({ VERCEL_ENV: "production" }), "live")
  assert.equal(resolveStoryTransportMode({ VERCEL_ENV: "preview" }), "log-only")
  assert.equal(resolveStoryTransportMode({}), "log-only")
  assert.equal(resolveStoryTransportMode({ VERCEL_ENV: "production", INSTAGRAM_STORY_TRANSPORT: "log" }), "log-only")
  assert.equal(resolveStoryTransportMode({ INSTAGRAM_STORY_TRANSPORT: "instagram" }), "live")
})

check("Instagram errors: retry, give up or reconnect", () => {
  assert.deepEqual(describeGraphFailure(400, { error: { code: 190, message: "Error validating access token" } }).tokenInvalid, true)
  assert.equal(describeGraphFailure(500, null).transient, true)
  assert.equal(describeGraphFailure(400, { error: { code: 4, message: "Application request limit reached" } }).transient, true)
  assert.equal(describeGraphFailure(400, { error: { code: 9004, message: "Only photo or video can be accepted as media type." } }).transient, true)
  const permanent = describeGraphFailure(400, { error: { code: 100, message: "Invalid parameter", error_user_msg: "The image is too small." } })
  assert.equal(permanent.transient, false)
  assert.equal(permanent.error, "Instagram said: The image is too small.")
})

check("signed picture addresses", () => {
  const previous = process.env.JWT_SECRET
  process.env.JWT_SECRET = "test-secret"
  try {
    const signature = signStoryImage("post_1")
    assert.ok(signature && signature.length === 32)
    assert.equal(verifyStoryImageSignature("post_1", signature), true)
    assert.equal(verifyStoryImageSignature("post_2", signature), false)
    assert.equal(verifyStoryImageSignature("post_1", "x"), false)
    assert.equal(buildStoryImageUrl("https://www.thecurrent.app", "post_1"), `https://www.thecurrent.app/api/social-media/story-image/post_1.jpg?sig=${signature}`)
    assert.equal(buildStoryImageUrl("", "post_1"), `/api/social-media/story-image/post_1.jpg?sig=${signature}`)
  } finally {
    process.env.JWT_SECRET = previous
  }
})

// ---- Wiring --------------------------------------------------------------------------------------------
check("switch, schedule, database script and reply hook are in place", () => {
  const feature = getStudioFeatureDefinition("instagram.autoStories")
  assert.ok(feature && feature.type === "boolean" && feature.default === false, "the per-studio switch starts off")
  const vercel = JSON.parse(read("vercel.json")) as { crons: { path: string; schedule: string }[] }
  assert.ok(vercel.crons.some((cron) => cron.path === "/api/cron/instagram-stories" && cron.schedule === "*/10 * * * *"))
  const sql = read("prisma/sql/add_instagram_auto_stories.sql")
  assert.doesNotMatch(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "InstagramStoryPost_classSessionId_key"/, "re-running the first file must not bring back one story per class")
  for (const table of ["InstagramStorySettings", "InstagramStoryRule", "InstagramStoryPost", "InstagramStoryReply"]) {
    assert.ok(sql.includes(`ALTER TABLE public."${table}" ENABLE ROW LEVEL SECURITY`), `${table} RLS`)
    assert.ok(sql.includes(`REVOKE ALL PRIVILEGES ON TABLE public."${table}" FROM anon, authenticated`), `${table} grants`)
  }
  assert.doesNotMatch(sql, /\bDROP\b|\bDELETE FROM\b|\bTRUNCATE\b|\bUPDATE\s+"/i, "additive only")
  const schema = read("prisma/schema.prisma")
  assert.match(schema, /model InstagramStoryPost \{[\s\S]*?classSessionId\s+String\n/, "a class can be on more than one story (the owner may pick it again)")
  assert.match(schema, /model InstagramStoryPost \{[\s\S]*?classSessionIds\s+String\[\]\s+@default\(\[\]\)/)
  assert.match(schema, /model InstagramStorySettings \{[\s\S]*?classesPerStory\s+Int\s+@default\(1\)/)
  const multiSql = read("prisma/sql/add_instagram_multi_class_stories.sql")
  for (const statement of [
    /ADD COLUMN IF NOT EXISTS "classesPerStory" INTEGER NOT NULL DEFAULT 1/,
    /ADD COLUMN IF NOT EXISTS "classSessionIds" TEXT\[\] NOT NULL DEFAULT ARRAY\[\]::TEXT\[\]/,
    /ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'RULE'/,
    /ADD COLUMN IF NOT EXISTS "createdById" TEXT/,
    /CREATE INDEX IF NOT EXISTS "InstagramStoryPost_classSessionId_idx"/,
  ]) {
    assert.match(multiSql, statement)
  }
  const sqlCode = multiSql.replace(/--.*$/gm, "")
  assert.deepEqual(sqlCode.match(/\bDROP\b[^;]*/gi), ['DROP INDEX IF EXISTS "InstagramStoryPost_classSessionId_key"'], "the only thing removed is the old unique index")
  assert.deepEqual(
    sqlCode.match(/\bUPDATE\b[^;]*/gi)?.map((statement) => statement.replace(/\s+/g, " ").trim()),
    ['UPDATE "InstagramStoryPost" SET "classSessionIds" = ARRAY["classSessionId"] WHERE cardinality("classSessionIds") = 0'],
    "the only data change fills the new list for stories made before it"
  )
  assert.doesNotMatch(sqlCode, /\bDELETE\b|\bTRUNCATE\b|\bALTER TABLE\b[^;]*\bDROP\b/i)
  const runner = read("src/lib/instagram-stories/runner.ts")
  const claim = runner.slice(runner.indexOf("async function claimStoryPost"), runner.indexOf("type PostRow"))
  assert.match(claim, /pg_advisory_xact_lock[\s\S]*params\.source === "RULE"[\s\S]*classSessionIds: \{ hasSome: classIds \}[\s\S]*instagramStoryPost\.create/, "under the lock, the rules never take a class that has been on a story")
  assert.match(runner, /options\.quiet && post\.source !== "OWNER"/, "quiet hours hold the rules' stories, not the owner's")
  assert.match(read("src/app/api/studio/instagram-stories/post/route.ts"), /AUTO_STORIES_SWITCH[\s\S]*role !== "OWNER"|role !== "OWNER"[\s\S]*AUTO_STORIES_SWITCH/, "owners only, and only with CURRENT's switch on")
  assert.match(read("src/app/s/[code]/route.ts"), /storyPagePath\(/, "a story with several classes opens the list page")
  assert.match(read("src/lib/instagram-stories/short-link.ts"), /\/story\/\$\{shortCode\}/)
  assert.match(read("src/app/s/[code]/[position]/route.ts"), /parseStoryClassPosition/)
  assert.match(read("src/app/(booking)/[subdomain]/story/[code]/page.tsx"), /index: false/, "the list page is kept out of search engines")
  assert.match(read("docs/sql-rollout-checklist.md"), /add_instagram_multi_class_stories\.sql/)
  assert.match(read("src/lib/social/instagram-webhooks.ts"), /answerAutoStoryReply\(/)
  assert.match(read("src/lib/instagram-stories/runner.ts"), /NOT_CANCELLED_BY_STUDIO/)
  assert.match(read("src/lib/instagram-stories/runner.ts"), /PLACE_HOLDING_BOOKING_STATUSES/)
  assert.match(read("src/lib/instagram-stories/runner.ts"), /classTypeId: \{ notIn: studio\.hiddenClassTypeIds \}/, "classes hidden from booking are never promoted")
  assert.match(read("src/lib/instagram-stories/runner.ts"), /teacherId: \{ notIn: studio\.hiddenTeacherIds \}/)
  assert.match(read("src/lib/instagram-stories/runner.ts"), /pg_advisory_xact_lock/, "one story at a time per studio")
  assert.match(read("docs/sql-rollout-checklist.md"), /add_instagram_auto_stories\.sql/)
})

async function renderCheck() {
  const design = buildStoryDesign({
    style: "LIGHT",
    callToAction: "LINK",
    headline: "Spaces available",
    brand: { name: "Reformed", country: "UK", primaryColor: "#111111" },
    timeZone: "Europe/London",
    appBaseUrl: "https://www.thecurrent.app",
    shortCode: "k7q2mx",
    classInfo: { name: "Reformer Flow", startTime: new Date("2026-09-30T18:00:00Z"), capacity: 12, booked: 3, teacherFirstName: "Sarah", locationName: null, showLocation: false },
  })
  const element = JSON.stringify(buildStoryElement(design, null))
  for (const text of ["Reformer Flow", "Wednesday 30 September", "7pm  ·  with Sarah", "9 spots left", "Book your spot", "thecurrent.app/s/k7q2mx", "Reformed"]) {
    assert.ok(element.includes(text), `story shows "${text}"`)
  }
  const jpeg = await renderStoryJpeg(design, { offline: true })
  const meta = await sharp(jpeg).metadata()
  assert.equal(meta.format, "jpeg", "Instagram takes JPEG only")
  assert.equal(meta.width, STORY_WIDTH)
  assert.equal(meta.height, STORY_HEIGHT)
  assert.equal(STORY_WIDTH / STORY_HEIGHT, 9 / 16)
  assert.ok(jpeg.byteLength < 8_000_000, "under Instagram's 8 MB")
  assert.notEqual(meta.isProgressive, true)

  for (const count of [2, 3, 4]) {
    const multi = buildStoryDesign({
      style: count === 3 ? "LIGHT" : "BRAND",
      callToAction: count === 4 ? "BIO" : "REPLY",
      headline: "Spaces this week",
      brand: { name: "Reformed", country: "UK", primaryColor: "#111111" },
      timeZone: "Europe/London",
      appBaseUrl: "https://www.thecurrent.app",
      shortCode: "k7q2mx",
      classes: Array.from({ length: count }, (_, index) => ({
        id: `c${index}`,
        name: ["Reformer Beginner", "Reformer Intermediate", "Athletic Reformer", "Men's Reformer"][index],
        startTime: new Date(Date.UTC(2026, 9, 27 + index, 18, 30)),
        capacity: 10,
        booked: index + 2,
        teacherFirstName: ["Sarah", "Jo", "Amy", null][index],
        locationName: "Belfast",
        showLocation: true,
      })),
    })
    const tree = JSON.stringify(buildStoryElement(multi, null))
    for (const item of multi.classes ?? []) {
      for (const text of [item.className, item.shortDateLabel, item.timeLabel, item.spotsLabel]) assert.ok(tree.includes(text), `${count}-class story shows "${text}"`)
    }
    assert.ok(tree.includes("Spaces this week"))
    assert.equal(tree.includes("with null"), false)
    const multiJpeg = await renderStoryJpeg(multi, { offline: true })
    const multiMeta = await sharp(multiJpeg).metadata()
    assert.equal(multiMeta.format, "jpeg")
    assert.equal(multiMeta.width, STORY_WIDTH)
    assert.equal(multiMeta.height, STORY_HEIGHT)
    assert.ok(multiJpeg.byteLength < 8_000_000)
  }
  checks += 1
}

renderCheck()
  .then(() => console.log(`PASS: ${checks} auto story checks (rules, grouping, picked classes, quiet hours, daily limit, designs, replies, Instagram errors, wiring, real 1080x1920 JPEGs)`))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })

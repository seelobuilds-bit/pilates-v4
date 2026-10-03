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
} from "../../src/lib/instagram-stories/design"
import { describeGraphFailure, resolveStoryTransportMode } from "../../src/lib/instagram-stories/graph"
import { buildStoryImageUrl, buildStoryShortLinkUrl, signStoryImage, verifyStoryImageSignature } from "../../src/lib/instagram-stories/links"
import {
  MIN_MINUTES_BEFORE_START,
  STORY_DEFAULT_RULE,
  STORY_DEFAULT_SETTINGS,
  StoryInputError,
  describeStoryReason,
  generateStoryShortCode,
  isBelowFill,
  isInQuietHours,
  matchStoryRule,
  normalizeStoryShortCode,
  parseStoryRulesInput,
  parseStorySettingsInput,
  planStoryRun,
  printedShortLink,
  quietHoursEndAfter,
  spotsLeftLabel,
  storyCallToActionCopy,
  storyDateLabel,
  storyReplyMessage,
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

check("the reason saved with each story", () => {
  const reason = describeStoryReason({ className: "Reformer Flow", booked: 3, capacity: 12, startTime: hoursFromNow(22), now, rule: { name: "Quiet class", fillBelowPercent: 40, hoursBefore: 24 } })
  assert.equal(reason, 'Reformer Flow had 3 of 12 places booked (25%) 22 hours before it started. Rule "Quiet class" posts for classes under 40% full in the 24 hours before they start.')
  assert.match(describeStoryReason({ className: "Barre", booked: 0, capacity: 1, startTime: new Date(now.getTime() + 75 * 60000), now, rule: quietRule }), /0 of 1 place booked \(0%\) 75 minutes before/)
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

check("dates and times in the class's time zone, always the real date", () => {
  const start = new Date("2026-09-30T18:00:00Z")
  assert.equal(storyDateLabel(start, "Europe/London"), "Wednesday 30 September")
  assert.equal(storyTimeLabel(start, "Europe/London"), "7pm")
  assert.equal(storyTimeLabel(new Date("2026-09-30T06:30:00Z"), "Europe/Dublin"), "7:30am")
  assert.equal(storyTimeLabel(new Date("2026-09-30T11:00:00Z"), "UTC"), "11am")
  assert.equal(storyTimeLabel(new Date("2026-09-30T12:15:00Z"), "UTC"), "12:15pm")
  assert.equal(storyTimeLabel(new Date("2026-09-30T00:00:00Z"), "UTC"), "12am")
  assert.equal(storyDateLabel(start, "America/New_York", true), "Wednesday, September 30")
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
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "InstagramStoryPost_classSessionId_key"/, "one story per class")
  for (const table of ["InstagramStorySettings", "InstagramStoryRule", "InstagramStoryPost", "InstagramStoryReply"]) {
    assert.ok(sql.includes(`ALTER TABLE public."${table}" ENABLE ROW LEVEL SECURITY`), `${table} RLS`)
    assert.ok(sql.includes(`REVOKE ALL PRIVILEGES ON TABLE public."${table}" FROM anon, authenticated`), `${table} grants`)
  }
  assert.doesNotMatch(sql, /\bDROP\b|\bDELETE FROM\b|\bTRUNCATE\b|\bUPDATE\s+"/i, "additive only")
  const schema = read("prisma/schema.prisma")
  assert.match(schema, /model InstagramStoryPost \{[\s\S]*?classSessionId\s+String\s+@unique/)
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
  checks += 1
}

renderCheck()
  .then(() => console.log(`PASS: ${checks} auto story checks (rules, quiet hours, daily limit, designs, Instagram errors, wiring, a real 1080x1920 JPEG)`))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })

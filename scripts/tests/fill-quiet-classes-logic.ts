import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// "Fill quiet classes" (balance push, 29 Nov 2026): which classes count as quiet, who counts as a
// regular of a class (same class type, weekday, start time and location), who is left out, the cap,
// sending hours, the one-email-per-member-per-class guard, the ready-made email and the switch.
import {
  FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS,
  FILL_QUIET_CLASSES_DEFAULTS,
  FILL_QUIET_CLASSES_SWITCH,
  buildFillQuietClassVars,
  buildFillQuietClassesEmail,
  classSlotKey,
  describeClassDay,
  describeFillQuietClassesRule,
  fillQuietClassIdempotencyKey,
  fillQuietClassesWindow,
  findRegularMembers,
  isClassQuiet,
  isWithinFillQuietClassesSendingHours,
  nextFillQuietClassesSendingStart,
  normalizeFillQuietClassesSettings,
  pickFillQuietClassRecipients,
  type FillQuietClassExclusions,
  type PastClassVisit,
} from "../../src/lib/marketing/fill-quiet-classes"
import {
  AUTOMATION_TRIGGER_KEYS,
  findUnsupportedAutomationVariables,
  getAutomationUrlVariableTokens,
  getAutomationVariableKeys,
  getAutomationTriggerValidationError,
  renderAutomationTemplate,
} from "../../src/lib/marketing/automation-variables"
import { describeSwitchOnAudience } from "../../src/lib/marketing/automation-status"
import { buildAutomationTestVars } from "../../src/lib/marketing/automation-test-send"
import {
  MARKETING_PREVIEW_VARIABLES,
  buildMarketingEmailHtml,
  buildPlainTextFromMarketingEmailBuilder,
} from "../../src/lib/marketing-message-preview"
import { marketingFeatures } from "../../src/lib/studio-features/areas/marketing"

const DUBLIN = "Europe/Dublin"
const HOUR = 3600000
const DAY = 24 * HOUR
const empty = new Set<string>()
const noExclusions: FillQuietClassExclusions = {
  alreadyInClass: empty,
  cannotEmail: empty,
  emailedRecently: empty,
  emailedForThisClass: empty,
}

// --- Settings ---------------------------------------------------------------------------------
{
  const defaults = normalizeFillQuietClassesSettings(null)
  assert.deepEqual(defaults, FILL_QUIET_CLASSES_DEFAULTS, "nothing saved means the defaults")
  assert.equal(defaults.windowStartHours, 24)
  assert.equal(defaults.windowEndHours, 36)
  assert.equal(defaults.fillBelowPercent, 50)
  assert.equal(defaults.minVisits, 3)
  assert.equal(defaults.lookbackWeeks, 8)
  assert.equal(defaults.cooldownDays, 7)
  assert.equal(defaults.maxPerClass, 20)

  const typed = normalizeFillQuietClassesSettings({
    windowStartHours: "12",
    windowEndHours: 48.9,
    quietRule: "people",
    fewerThanPeople: "5",
    minVisits: 0,
    lookbackWeeks: 999,
    cooldownDays: "",
    maxPerClass: -3,
  })
  assert.equal(typed.windowStartHours, 12)
  assert.equal(typed.windowEndHours, 48, "whole hours only")
  assert.equal(typed.quietRule, "people")
  assert.equal(typed.fewerThanPeople, 5)
  assert.equal(typed.minVisits, 1, "at least one visit")
  assert.equal(typed.lookbackWeeks, 26, "capped at 26 weeks")
  assert.equal(typed.cooldownDays, 7, "blank means the default")
  assert.equal(typed.maxPerClass, 1, "at least one person")
  assert.equal(normalizeFillQuietClassesSettings({ quietRule: "anything" }).quietRule, "percent")

  const backwards = normalizeFillQuietClassesSettings({ windowStartHours: 40, windowEndHours: 30 })
  assert.ok(backwards.windowEndHours > backwards.windowStartHours, "the window always has some length")

  const now = new Date("2026-12-01T10:00:00Z")
  const window = fillQuietClassesWindow(now, defaults)
  assert.equal(window.from.getTime(), now.getTime() + 24 * HOUR)
  assert.equal(window.to.getTime(), now.getTime() + 36 * HOUR)
  const tight = fillQuietClassesWindow(now, normalizeFillQuietClassesSettings({ windowStartHours: 1, windowEndHours: 3 }))
  assert.ok(tight.from.getTime() >= now.getTime() + HOUR, "never a class starting within the hour")
}

// --- Which classes are quiet --------------------------------------------------------------------
{
  const percent = FILL_QUIET_CLASSES_DEFAULTS
  assert.equal(isClassQuiet({ booked: 5, capacity: 12 }, percent), true, "5 of 12 is under half full")
  assert.equal(isClassQuiet({ booked: 6, capacity: 12 }, percent), false, "exactly half full is not quiet")
  assert.equal(isClassQuiet({ booked: 0, capacity: 12 }, percent), true)
  assert.equal(isClassQuiet({ booked: 12, capacity: 12 }, percent), false, "full is never quiet")
  assert.equal(isClassQuiet({ booked: 0, capacity: 0 }, percent), false, "a cancelled class (no places) is never quiet")
  const people = normalizeFillQuietClassesSettings({ quietRule: "people", fewerThanPeople: 4 })
  assert.equal(isClassQuiet({ booked: 3, capacity: 12 }, people), true, "3 booked is fewer than 4")
  assert.equal(isClassQuiet({ booked: 4, capacity: 12 }, people), false)
  assert.equal(isClassQuiet({ booked: 2, capacity: 2 }, normalizeFillQuietClassesSettings({ quietRule: "people", fewerThanPeople: 4 })), false, "full beats the people rule")
}

// --- Same class at the same time -----------------------------------------------------------------
{
  // Tuesday 18:30 Dublin time in summer time (IST, UTC+1) and in winter (GMT): the same slot.
  const octoberTuesday = new Date("2026-10-20T17:30:00Z")
  const decemberTuesday = new Date("2026-12-01T18:30:00Z")
  assert.equal(classSlotKey(octoberTuesday, DUBLIN), "Tue|18:30")
  assert.equal(classSlotKey(decemberTuesday, DUBLIN), "Tue|18:30", "summer time changes don't break the match")
  assert.notEqual(classSlotKey(new Date("2026-12-01T19:30:00Z"), DUBLIN), "Tue|18:30", "a different start time is a different class")
  assert.notEqual(classSlotKey(new Date("2026-12-02T18:30:00Z"), DUBLIN), "Tue|18:30", "a different weekday is a different class")
}

// --- Regulars ----------------------------------------------------------------------------------
const target = {
  startTime: new Date("2026-12-08T18:30:00Z"), // Tuesday 18:30 Dublin
  classTypeId: "reformer",
  locationId: "clane",
  timeZone: DUBLIN,
}
function tuesdays(count: number, fromWeeksAgo = 1) {
  return Array.from({ length: count }, (_, index) => new Date(target.startTime.getTime() - (fromWeeksAgo + index) * 7 * DAY))
}
function visit(clientId: string, startTime: Date, overrides: Partial<PastClassVisit> = {}): PastClassVisit {
  return {
    clientId,
    classSessionId: `${overrides.classTypeId || "reformer"}-${overrides.locationId || "clane"}-${startTime.toISOString()}`,
    startTime,
    classTypeId: "reformer",
    locationId: "clane",
    timeZone: DUBLIN,
    ...overrides,
  }
}
{
  const visits: PastClassVisit[] = [
    // Aoife: 5 of the last Tuesdays at 18:30 in Clane (one crosses the summer time change).
    ...tuesdays(4).map((date) => visit("aoife", date)),
    visit("aoife", new Date("2026-10-20T17:30:00Z")),
    // Brian: 3 Tuesdays, the most recent last week.
    ...tuesdays(3).map((date) => visit("brian", date)),
    // Cara: 3 Tuesdays, but older ones (so Brian ranks first at the same count).
    ...tuesdays(3, 3).map((date) => visit("cara", date)),
    // Dan: only twice. Not a regular at the default of 3.
    ...tuesdays(2).map((date) => visit("dan", date)),
    // Eve: lots of classes, but none of them this one.
    ...tuesdays(4).map((date) => visit("eve", new Date(date.getTime() + HOUR))), // 19:30
    ...tuesdays(4).map((date) => visit("eve", new Date(date.getTime() + DAY))), // Wednesday
    ...tuesdays(4).map((date) => visit("eve", date, { classTypeId: "mat" })), // another class type
    ...tuesdays(4).map((date) => visit("eve", date, { locationId: "bray" })), // another location
    // Finn: the same class booked twice in one week counts once (two places, one visit).
    ...tuesdays(2).map((date) => visit("finn", date)),
    visit("finn", tuesdays(1)[0]),
    // Gail: the bookings are on or after the class itself (future bookings are not history).
    visit("gail", target.startTime),
    visit("gail", new Date(target.startTime.getTime() + 7 * DAY)),
    visit("gail", new Date(target.startTime.getTime() + 14 * DAY)),
  ]
  const regulars = findRegularMembers(target, visits, 3)
  assert.deepEqual(
    regulars.map((member) => [member.clientId, member.visits]),
    [
      ["aoife", 5],
      ["brian", 3],
      ["cara", 3],
    ],
    "only people who came to this same class 3+ times, most visits first, then the most recent"
  )
  assert.equal(findRegularMembers(target, visits, 2).some((member) => member.clientId === "dan"), true, "the minimum is adjustable")
  assert.equal(findRegularMembers(target, visits, 2).some((member) => member.clientId === "finn"), true)
  assert.equal(findRegularMembers(target, visits, 3).some((member) => member.clientId === "finn"), false, "two places in one class is one visit")
  assert.equal(findRegularMembers(target, visits, 1).some((member) => member.clientId === "eve"), false, "other times, days, classes and places never count")
  assert.equal(findRegularMembers(target, visits, 1).some((member) => member.clientId === "gail"), false, "only classes before this one count")

  // --- Who is left out, and the cap -------------------------------------------------------------
  const picked = pickFillQuietClassRecipients({ regulars, exclusions: noExclusions, maxPerClass: 20, alreadyQueued: 0 })
  assert.deepEqual(picked.map((member) => member.clientId), ["aoife", "brian", "cara"])
  for (const [reason, exclusions] of [
    ["booked or on the waiting list", { ...noExclusions, alreadyInClass: new Set(["aoife"]) }],
    ["no marketing consent, bounced or switched off", { ...noExclusions, cannotEmail: new Set(["aoife"]) }],
    ["had one of these emails recently", { ...noExclusions, emailedRecently: new Set(["aoife"]) }],
    ["already emailed about this class", { ...noExclusions, emailedForThisClass: new Set(["aoife"]) }],
    ["outside the automation's groups", { ...noExclusions, outsideGroups: new Set(["aoife"]) }],
  ] as const) {
    const result = pickFillQuietClassRecipients({ regulars, exclusions, maxPerClass: 20, alreadyQueued: 0 })
    assert.deepEqual(result.map((member) => member.clientId), ["brian", "cara"], `left out when ${reason}`)
  }
  assert.deepEqual(
    pickFillQuietClassRecipients({ regulars, exclusions: noExclusions, maxPerClass: 2, alreadyQueued: 0 }).map((member) => member.clientId),
    ["aoife", "brian"],
    "the cap keeps the best matches"
  )

  // --- The double-send guard across passes -----------------------------------------------------
  // Pass 1 emails up to the cap; pass 2 (five minutes later, class still quiet) must not email the
  // same people again, and only tops up to the cap.
  const pass1 = pickFillQuietClassRecipients({ regulars, exclusions: noExclusions, maxPerClass: 2, alreadyQueued: 0 })
  const emailedForThisClass = new Set(pass1.map((member) => member.clientId))
  const pass2 = pickFillQuietClassRecipients({
    regulars,
    exclusions: { ...noExclusions, emailedForThisClass },
    maxPerClass: 2,
    alreadyQueued: emailedForThisClass.size,
  })
  assert.deepEqual(pass2, [], "the cap is already reached: nobody else, and nobody twice")
  const pass2Bigger = pickFillQuietClassRecipients({
    regulars,
    exclusions: { ...noExclusions, emailedForThisClass },
    maxPerClass: 3,
    alreadyQueued: emailedForThisClass.size,
  })
  assert.deepEqual(pass2Bigger.map((member) => member.clientId), ["cara"], "raising the cap only adds new people")

  // One job key per member per class, whichever automation (or pass) makes it.
  assert.equal(fillQuietClassIdempotencyKey("class-1", "aoife"), fillQuietClassIdempotencyKey("class-1", "aoife"))
  assert.notEqual(fillQuietClassIdempotencyKey("class-1", "aoife"), fillQuietClassIdempotencyKey("class-2", "aoife"))
  assert.notEqual(fillQuietClassIdempotencyKey("class-1", "aoife"), fillQuietClassIdempotencyKey("class-1", "brian"))
  assert.ok(!fillQuietClassIdempotencyKey("class-1", "aoife").includes("automation"), "the key has no automation id in it")
}

// --- Sending hours and day words ---------------------------------------------------------------
{
  assert.equal(isWithinFillQuietClassesSendingHours(new Date("2026-12-01T08:59:00Z"), DUBLIN), false, "08:59 is too early")
  assert.equal(isWithinFillQuietClassesSendingHours(new Date("2026-12-01T09:00:00Z"), DUBLIN), true, "from 09:00")
  assert.equal(isWithinFillQuietClassesSendingHours(new Date("2026-12-01T20:59:00Z"), DUBLIN), true)
  assert.equal(isWithinFillQuietClassesSendingHours(new Date("2026-12-01T21:00:00Z"), DUBLIN), false, "until 21:00")
  assert.equal(isWithinFillQuietClassesSendingHours(new Date("2026-07-01T08:30:00Z"), DUBLIN), true, "studio time: 09:30 in summer")
  assert.equal(nextFillQuietClassesSendingStart(new Date("2026-12-01T22:00:00Z"), DUBLIN).toISOString(), "2026-12-02T09:00:00.000Z")
  assert.equal(nextFillQuietClassesSendingStart(new Date("2026-12-01T06:00:00Z"), DUBLIN).toISOString(), "2026-12-01T09:00:00.000Z")
  assert.equal(nextFillQuietClassesSendingStart(new Date("2026-07-01T22:00:00Z"), DUBLIN).toISOString(), "2026-07-02T08:00:00.000Z", "09:00 Irish summer time")

  const now = new Date("2026-12-01T10:00:00Z") // Tuesday
  assert.equal(describeClassDay(new Date("2026-12-01T18:30:00Z"), now, DUBLIN), "today")
  assert.equal(describeClassDay(new Date("2026-12-02T07:00:00Z"), now, DUBLIN), "tomorrow")
  assert.equal(describeClassDay(new Date("2026-12-04T07:00:00Z"), now, DUBLIN), "Friday")

  const vars = buildFillQuietClassVars({
    className: "Reformer Flow",
    startTime: new Date("2026-12-02T18:30:00Z"),
    timeZone: DUBLIN,
    now,
    locationName: "Clane",
    teacherName: "Kelly O'Neill",
    spotsLeft: 1,
    visits: 6,
    classBookingLink: "https://www.thecurrent.app/balance/book?classSessionId=abc&link=x",
  })
  assert.equal(vars.classWeekday, "Wednesday")
  assert.equal(vars.classDay, "tomorrow")
  assert.equal(vars.time, "6:30 PM")
  assert.equal(vars.spotsLeft, "1 spot")
  assert.equal(vars.timesBooked, "6")
  assert.ok(vars.classBookingLink.includes("classSessionId=abc"))
}

// --- The ready-made email and its variables ----------------------------------------------------
{
  assert.ok((AUTOMATION_TRIGGER_KEYS as readonly string[]).includes("FILL_QUIET_CLASSES"))
  const keys = getAutomationVariableKeys("FILL_QUIET_CLASSES")
  for (const key of ["firstName", "studioName", "className", "classWeekday", "classDay", "time", "locationName", "spotsLeft", "classBookingLink"]) {
    assert.ok(keys.includes(key), `{${key}} is offered for this trigger`)
  }
  assert.ok(getAutomationUrlVariableTokens("FILL_QUIET_CLASSES").includes("{classBookingLink}"), "the class link can go on a button")
  assert.deepEqual(findUnsupportedAutomationVariables("CREDITS_LOW", ["Book {classBookingLink}"]), ["classBookingLink"], "other automations can't use the class link")

  const email = buildFillQuietClassesEmail()
  const button = email.blocks.find((block) => block.type === "button")
  assert.ok(button && "url" in button && button.url === "{classBookingLink}", "the button goes straight to that class's booking")
  const plain = buildPlainTextFromMarketingEmailBuilder(email)
  assert.deepEqual(findUnsupportedAutomationVariables("FILL_QUIET_CLASSES", [plain, "A spot is free in {classDay}'s {className}"]), [])
  assert.equal(
    getAutomationTriggerValidationError({ trigger: "FILL_QUIET_CLASSES", segmentCount: 0, steps: [{ subject: "x", body: plain, htmlBody: null }] }),
    null,
    "the ready-made email saves as it is"
  )
  const rendered = renderAutomationTemplate(plain, {
    firstName: "Aoife",
    className: "Reformer Flow",
    classWeekday: "Tuesday",
    time: "6:30 PM",
    classDay: "tomorrow",
    locationName: "Clane",
    studioName: "balance",
  })
  assert.ok(
    rendered.includes("We see you often come to Reformer Flow on Tuesdays at 6:30 PM. There's a spot free in tomorrow's class at Clane"),
    "reads naturally once filled in"
  )

  const testVars = buildAutomationTestVars({ studioName: "balance", bookingLink: "https://example.test/balance/book", baseUrl: "https://example.test" })
  for (const key of ["classWeekday", "classDay", "spotsLeft", "timesBooked", "classBookingLink"]) {
    assert.ok(testVars[key], `a test send fills in {${key}}`)
  }
  assert.equal(testVars.classBookingLink, "https://example.test/balance/book", "a test never links to a real member's class booking")

  const audience = describeSwitchOnAudience({ trigger: "FILL_QUIET_CLASSES", fillClassSettings: null })
  assert.ok(audience.includes("Nobody is emailed about past classes"))
  assert.ok(audience.includes("between 9am and 9pm"))
  assert.ok(describeFillQuietClassesRule(FILL_QUIET_CLASSES_DEFAULTS).includes("24 to 36 hours"))
}

// --- Every placeholder fills in: builder preview, test send and the real send -------------------
// (Staging, 29 Nov: the builder preview showed "{classWeekday}s" and "{classDay}'s" unfilled.)
{
  const email = buildFillQuietClassesEmail()
  const plain = buildPlainTextFromMarketingEmailBuilder(email)
  const { subject, preheader } = FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS
  const tokensIn = (text: string) => [...text.matchAll(/\{\{?([a-zA-Z][a-zA-Z0-9]*)\}\}?/g)].map((match) => match[1])
  const button = email.blocks.find((block) => block.type === "button")
  const emailKeys = new Set([...tokensIn(plain), ...tokensIn(subject), ...tokensIn(preheader), ...tokensIn((button && "url" in button ? button.url : "") ?? "")])
  assert.ok(emailKeys.has("classWeekday") && emailKeys.has("classDay") && emailKeys.has("classBookingLink"))
  // Everything the email uses, plus every chip the builder offers for this trigger.
  const keys = new Set([...emailKeys, ...getAutomationVariableKeys("FILL_QUIET_CLASSES"), "classDate", "classTime"])

  // 1. The builder preview (sample words).
  for (const key of keys) assert.ok(MARKETING_PREVIEW_VARIABLES[key], `the builder preview has a sample for {${key}}`)
  const previewHtml = buildMarketingEmailHtml({ subject, preheader, body: plain, builder: email, renderMode: "preview" })
  assert.deepEqual(tokensIn(previewHtml), [], "nothing is left unfilled in the builder preview")
  assert.ok(previewHtml.includes("on Thursdays at 9:30 AM"), "the preview reads naturally")

  // 2. A test send.
  const testVars = buildAutomationTestVars({ studioName: "balance", bookingLink: "https://example.test/balance/book", baseUrl: "https://example.test" })
  for (const key of keys) assert.ok(testVars[key], `a test send fills in {${key}}`)
  const testText = renderAutomationTemplate([subject, preheader, plain].join("\n"), testVars)
  assert.deepEqual(tokensIn(testText), [], "nothing is left unfilled in a test send")

  // 3. The real send: the worker's own names plus the class's details.
  const realVars: Record<string, string> = {
    firstName: "Aoife",
    lastName: "Byrne",
    studioName: "balance",
    bookingLink: "https://example.test/balance/book",
    ...buildFillQuietClassVars({
      className: "Reformer Flow",
      startTime: new Date("2026-12-01T18:30:00Z"),
      timeZone: DUBLIN,
      now: new Date("2026-11-30T09:00:00Z"),
      locationName: "Clane",
      teacherName: "Kelly",
      spotsLeft: 4,
      visits: 6,
      classBookingLink: "https://example.test/balance/book?class=abc",
    }),
  }
  for (const key of keys) assert.ok(realVars[key], `a real send fills in {${key}}`)
  const realText = renderAutomationTemplate([subject, preheader, plain].join("\n"), realVars)
  assert.ok(realText.includes("A spot is free in tomorrow's Reformer Flow"), realText)
  assert.ok(realText.includes("on Tuesdays at 6:30 PM. There's a spot free in tomorrow's class at Clane"), realText)
}

// --- Off by default, and wired the safe way -----------------------------------------------------
{
  const feature = marketingFeatures.find((item) => item.key === FILL_QUIET_CLASSES_SWITCH)
  assert.ok(feature, "the per-studio switch exists")
  assert.equal(feature.default, false, "off for every studio by default")

  const root = join(__dirname, "../..")
  const jobs = readFileSync(join(root, "src/lib/automation-jobs.ts"), "utf8")
  assert.ok(jobs.includes("idempotencyKey: fillQuietClassIdempotencyKey(plan.classSessionId, recipient.client.id)"), "jobs use the per-member-per-class key")
  assert.ok(jobs.includes("skipDuplicates: true"), "a repeated key is never inserted twice")
  assert.ok(jobs.includes("await syncFillQuietClassesAutomations()"), "the five-minute automation run looks for quiet classes")
  assert.ok(jobs.includes("isWithinFillQuietClassesSendingHours(now, studio.timeZone)"), "only queued in sending hours")
  assert.ok(jobs.includes("fillQuietClassStopReason({"), "checked again right before sending")
  assert.ok(jobs.includes('isStudioFeatureOn(job.studioId, FILL_QUIET_CLASSES_SWITCH)'), "nothing sends once the switch is off")
  const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8")
  assert.match(schema, /idempotencyKey\s+String\s+@unique/, "the job key is unique in the database")
  const planner = readFileSync(join(root, "src/lib/marketing/fill-quiet-classes-planner.ts"), "utf8")
  assert.ok(planner.includes('status: { in: ["BOUNCED", "COMPLAINED"] }'), "earlier bounces and complaints are left out")
  assert.ok(planner.includes('canReachMarketingClient("EMAIL", client)'), "only people with email marketing consent")
  assert.ok(planner.includes("db.waitlist.findMany"), "people on the waiting list are left out")
  const gate = readFileSync(join(root, "src/lib/marketing/fill-quiet-classes-gate.ts"), "utf8")
  assert.ok(gate.includes("isStudioFeatureOn(studioId, FILL_QUIET_CLASSES_SWITCH)"), "the builder and API need the switch")
  const sql = readFileSync(join(root, "prisma/sql/add_fill_quiet_classes_automation.sql"), "utf8")
  assert.ok(sql.includes("ADD VALUE IF NOT EXISTS 'FILL_QUIET_CLASSES'") && sql.includes("ADD COLUMN IF NOT EXISTS \"fillClassSettings\""), "the SQL is additive and safe to re-run")
}

console.log("fill quiet classes logic: all checks passed")

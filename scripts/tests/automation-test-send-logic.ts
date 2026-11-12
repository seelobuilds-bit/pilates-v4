import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { renderAutomationMessage, copyUsesAutomationFormLink } from "../../src/lib/marketing/automation-message"
import {
  AUTOMATION_TEST_SUBJECT_PREFIX,
  buildAutomationTestLinkUrl,
  buildAutomationTestVars,
  withAutomationTestSubject,
} from "../../src/lib/marketing/automation-test-send"
import { ALL_AUTOMATION_VARIABLE_KEYS, getSupportedAutomationVariableKeys } from "../../src/lib/marketing/automation-variables"
import { describeAutomationStatus, describeSwitchOnAudience, isAutomationOn } from "../../src/lib/marketing/automation-status"

const readSource = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8")
const BASE = "https://www.thecurrent.app"

// --- sample details: every variable an automation can use gets a realistic value ----------------
{
  const vars = buildAutomationTestVars({
    studioName: "Riverside Pilates",
    bookingLink: `${BASE}/riverside/book`,
    baseUrl: BASE,
    timeZone: "Europe/Dublin",
    now: new Date("2026-09-25T10:00:00Z"),
    recipient: { firstName: "Charlie", lastName: "Owner" },
    triggerDays: 30,
    locationName: "Donegal Town",
    teacherName: "Sarah Kelly",
    segmentName: "Bought the intro offer but nothing since",
    formTitle: "Health questionnaire",
    hasLinkedForm: true,
  })
  for (const key of ALL_AUTOMATION_VARIABLE_KEYS) {
    assert.ok(typeof vars[key] === "string" && vars[key]!.trim().length > 0, `test sample fills {${key}}`)
  }
  assert.equal(vars.studioName, "Riverside Pilates", "the studio's real name is used, never a sample")
  assert.equal(vars.bookingLink, `${BASE}/riverside/book`, "the studio's real booking link is used")
  assert.equal(vars.firstName, "Charlie", "the owner's own name stands in for the customer")
  assert.equal(vars.inactiveDays, "30", "inactive days follow the automation's setting")
  assert.equal(vars.date, "Thursday, October 1, 2026", "the sample class is next Thursday, written like a real send")
  assert.equal(vars.time, "9:30 AM")
  assert.equal(vars.formLink, buildAutomationTestLinkUrl(BASE, "form"), "a test never creates a real form request")
  assert.equal(vars.reviewLink, buildAutomationTestLinkUrl(BASE, "review"), "a test never creates a real review request")
  assert.equal(vars.referralLink, buildAutomationTestLinkUrl(BASE, "referral"), "a test never makes a refer a friend link for the owner")
  assert.match(readSource("src/app/api/marketing/test-link/route.ts"), /referral:\s*"In the real email, this is the person's own refer a friend link/)

  const noForm = buildAutomationTestVars({ studioName: "S", bookingLink: null, baseUrl: BASE })
  assert.equal(noForm.formLink, undefined, "no linked form means no form link, exactly like a real send")
  assert.equal(noForm.firstName, "Ava", "a sample customer name when the owner has none")
  assert.equal(noForm.inactiveDays, "30", "defaults match the builder's defaults")
  assert.equal(noForm.daysBeforeExpiry, "7")
  assert.equal(noForm.daysSinceSignup, "3")
}

// --- both brace styles fill in, in the subject, the text and the HTML --------------------------
{
  const vars = { firstName: "Ava", studioName: "Riverside & Co", bookingLink: `${BASE}/riverside/book`, inactiveDays: "30" }
  const rendered = renderAutomationMessage({
    channel: "EMAIL",
    subject: "{firstName}, we miss you at {{studioName}}",
    body: "Hi {{firstName}}, it has been {inactiveDays} days. Book: {bookingLink}",
    htmlBody: '<!doctype html><html><body><p>Hi {firstName} from {{studioName}}</p><a href="{bookingLink}">Book</a></body></html>',
    vars,
    optOutUrl: buildAutomationTestLinkUrl(BASE, "opt-out"),
  })
  assert.equal(rendered.subject, "Ava, we miss you at Riverside & Co", "subject: {single} and {{double}} both fill")
  assert.match(rendered.body, /^Hi Ava, it has been 30 days\. Book: https:\/\/www\.thecurrent\.app\/riverside\/book/, "text: both fill")
  assert.match(rendered.htmlBody || "", /Hi Ava from Riverside &amp; Co/, "html: both fill, values escaped")
  assert.doesNotMatch(`${rendered.subject} ${rendered.body} ${rendered.htmlBody}`, /\{\{?[a-zA-Z]+\}?\}/, "no token is left behind")
  assert.match(rendered.htmlBody || "", /api\/marketing\/test-link\?for=opt-out/, "the test opt-out line points at the harmless test page")
  assert.match(rendered.htmlBody || "", /opt out of marketing messages[\s\S]*<\/body>/, "opt-out line sits inside the document, like a real send")
}

// --- the form link is added once, whichever brace style the copy uses ---------------------------
{
  const vars = { firstName: "Ava", formLink: `${BASE}/forms/abc`, formTitle: "Waiver" }
  for (const token of ["{formLink}", "{{formLink}}"]) {
    const rendered = renderAutomationMessage({ channel: "EMAIL", subject: "S", body: `Sign here: ${token}`, htmlBody: null, vars, optOutUrl: null })
    assert.equal(rendered.body.split(vars.formLink).length - 1, 1, `${token}: the form link appears exactly once`)
  }
  const appended = renderAutomationMessage({ channel: "EMAIL", subject: "S", body: "Hello", htmlBody: null, vars, optOutUrl: null })
  assert.match(appended.body, /Complete Waiver: https:\/\/www\.thecurrent\.app\/forms\/abc$/, "copy without the link gets it added at the end")
  assert.match(appended.htmlBody || "", /<a href="https:\/\/www\.thecurrent\.app\/forms\/abc">Complete Waiver<\/a>/)
  assert.equal(copyUsesAutomationFormLink("x {formLink}"), true)
  assert.equal(copyUsesAutomationFormLink("x {{formLink}}"), true)
  assert.equal(copyUsesAutomationFormLink("x formLink"), false)
}

// --- texts get the opt-out line too; subject prefix is added once ------------------------------
{
  const sms = renderAutomationMessage({ channel: "SMS", subject: null, body: "Hi {firstName}", htmlBody: null, vars: { firstName: "Ava" }, optOutUrl: "https://x.test/o" })
  assert.equal(sms.body, "Hi Ava\n\nOpt out: https://x.test/o")
  assert.equal(withAutomationTestSubject("Welcome"), `${AUTOMATION_TEST_SUBJECT_PREFIX}Welcome`)
  assert.equal(withAutomationTestSubject("[Test] Welcome"), "[Test] Welcome", "never [Test] [Test]")
}

// --- every trigger's own variables are covered by the samples -----------------------------------
for (const trigger of ["CLIENT_INACTIVE", "MEMBERSHIP_EXPIRING", "SEGMENT_JOINED", "SIGNUP_NO_BOOKING", "CLASS_REMINDER", "REVIEW_REQUEST", "BIRTHDAY"]) {
  const vars = buildAutomationTestVars({ studioName: "S", bookingLink: `${BASE}/s/book`, baseUrl: BASE, hasLinkedForm: true })
  for (const key of getSupportedAutomationVariableKeys(trigger)) {
    assert.ok(vars[key], `${trigger}: {${key}} has a sample value`)
  }
}

// --- on/off wording and the switch-on question --------------------------------------------------
assert.equal(isAutomationOn("ACTIVE"), true)
for (const status of ["DRAFT", "PAUSED", "ARCHIVED"]) assert.equal(isAutomationOn(status), false, `${status} is off`)
assert.deepEqual(describeAutomationStatus("DRAFT"), { on: false, label: "Off", detail: "Draft: nobody receives this email" })
assert.equal(describeAutomationStatus("ACTIVE").label, "On")
assert.match(describeSwitchOnAudience({ trigger: "CLIENT_INACTIVE", triggerDays: 45 }), /not booked for 45 days gets it straight away/)
assert.match(describeSwitchOnAudience({ trigger: "SEGMENT_JOINED" }), /Nobody is emailed straight away/)
assert.match(describeSwitchOnAudience({ trigger: "WELCOME" }), /sign up from now on/)
assert.match(describeSwitchOnAudience({ trigger: "CLASS_REMINDER", reminderHours: 2 }), /2 hours before their class/)
assert.match(describeSwitchOnAudience({ trigger: "BIRTHDAY", hasSegments: true }), /Only people in the chosen groups/)
assert.match(describeSwitchOnAudience({ trigger: "BIRTHDAY" }), /said yes to marketing messages/)

// --- wiring: a test never enrols, queues or switches on, and saving never changes on/off --------
const route = readSource("src/app/api/studio/automations/test-send/route.ts")
assert.match(route, /requireStudioFeatureGate\(studioId, "marketingEnabled", "Marketing"\)/)
assert.match(route, /renderAutomationMessage\(/, "the test renders with the same function as real sends")
assert.match(route, /withAutomationTestSubject\(/, "the test subject starts with [Test]")
assert.doesNotMatch(route, /automationJob|syncAutomationJobs|automation\.update|automation\.create|message\.create|createClientFormRequest|createTeacherReview/, "a test writes nothing")
const jobs = readSource("src/lib/automation-jobs.ts")
assert.match(jobs, /renderAutomationMessage\(\{/, "real sends use the shared renderer")
assert.match(jobs, /"List-Unsubscribe": `<\$\{optOutUrl\}>`/, "automation emails carry a one-click unsubscribe header")

const editPage = readSource("src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx")
assert.doesNotMatch(editPage, /<SelectItem value="ACTIVE">/, "on/off is no longer a box among the settings")
const buildPayload = editPage.slice(editPage.indexOf("const buildPayload"), editPage.indexOf("const saveForm"))
assert.doesNotMatch(buildPayload, /\bstatus\b/, "saving never sends on/off")
assert.match(editPage, /<AutomationStatusBanner/, "the edit screen shows On or Off at the top")
assert.match(editPage, /<AutomationTestSend/, "the edit screen has Send a test")
const newPage = readSource("src/app/(dashboard)/studio/marketing/automations/new/page.tsx")
assert.match(newPage, /Save as draft \(stays off\)/)
assert.match(newPage, /onClick=\{\(\) => setConfirmSwitchOn\(true\)\}/, "switching on from the builder asks first")
assert.match(newPage, /<AutomationTestSend/, "the builder has Send a test")
const listPage = readSource("src/app/(dashboard)/studio/marketing/page.tsx")
assert.match(listPage, /<AutomationStatusChip status=\{automation\.status\} \/>/, "each list row says On or Off")
assert.match(listPage, /onCheckedChange=\{\(\) => requestToggleAutomation\(automation\)\}/, "switching on from the list asks first")
const testLink = readSource("src/app/api/marketing/test-link/route.ts")
assert.doesNotMatch(testLink, /db\.|searchParams\.get\("for"\) \|\| ""\)[\s\S]*\$\{kind\}/, "the test-link page changes nothing and never echoes the query")

console.log("Automation test send logic passed")

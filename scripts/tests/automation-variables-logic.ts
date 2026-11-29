import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  describeUnsupportedAutomationVariables,
  findUnsupportedAutomationVariables,
  getAutomationPresetKeys,
  getAutomationTriggerValidationError,
  getAutomationUrlVariableTokens,
  getAutomationVariableTokens,
  renderAutomationTemplate,
} from "../../src/lib/marketing/automation-variables"

const readSource = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8")

// --- which variables each trigger offers ---------------------------------------------
const base = ["{firstName}", "{lastName}", "{studioName}", "{bookingLink}"]
assert.deepEqual(getAutomationVariableTokens("WELCOME"), base, "sign-up automations offer only the always-available variables")
assert.deepEqual(getAutomationVariableTokens("BIRTHDAY"), [...base, "{birthdayDate}"])
assert.ok(!getAutomationVariableTokens("BIRTHDAY").includes("{className}"), "class name is not offered without a class")
assert.ok(!getAutomationVariableTokens("CLIENT_INACTIVE").includes("{reviewLink}"), "review link is not offered without a class")
for (const trigger of ["BOOKING_CONFIRMED", "BOOKING_CANCELLED", "CLASS_REMINDER", "CLASS_FOLLOWUP", "REVIEW_REQUEST"]) {
  const tokens = getAutomationVariableTokens(trigger)
  for (const token of ["{className}", "{date}", "{time}", "{locationName}", "{teacherName}"]) {
    assert.ok(tokens.includes(token), `${trigger} should offer ${token}`)
  }
}
assert.ok(getAutomationVariableTokens("CLASS_FOLLOWUP").includes("{reviewLink}"), "follow-ups can carry a review link")
assert.ok(getAutomationVariableTokens("REVIEW_REQUEST").includes("{reviewLink}"), "review requests carry a review link")
assert.ok(!getAutomationVariableTokens("CLASS_REMINDER").includes("{reviewLink}"), "a reminder is sent before the class, so no review link")
assert.deepEqual(getAutomationUrlVariableTokens("WELCOME"), ["{bookingLink}"])
assert.deepEqual(getAutomationUrlVariableTokens("CLASS_FOLLOWUP"), ["{bookingLink}", "{reviewLink}"])
assert.ok(getAutomationVariableTokens("SIGNUP_NO_BOOKING").includes("{daysSinceSignup}"))
assert.ok(getAutomationVariableTokens("SEGMENT_JOINED").includes("{segmentName}"))
assert.ok(getAutomationPresetKeys("CLASS_REMINDER").includes("classReminder"))
assert.ok(!getAutomationPresetKeys("BIRTHDAY").includes("classReminder"), "the class reminder preset needs a class")

// --- catching variables a trigger cannot fill in ---------------------------------------
assert.deepEqual(findUnsupportedAutomationVariables("BIRTHDAY", ["Hi {firstName}", "See you at {className}"]), ["className"])
assert.deepEqual(findUnsupportedAutomationVariables("WELCOME", ["<a href=\"{{reviewLink}}\">x</a>"]), ["reviewLink"], "both brace styles are checked")
assert.deepEqual(findUnsupportedAutomationVariables("CLASS_FOLLOWUP", ["{className} {date} {time} {{classDate}} {reviewLink}"]), [])
assert.deepEqual(findUnsupportedAutomationVariables("WELCOME", ["a{color:red} {notAVariable} {{formLink}}"]), [], "unknown braces and form links are not flagged")
assert.match(describeUnsupportedAutomationVariables(["className"]), /\{className\} can't be filled in for this trigger\. Remove it to save\./)
assert.match(describeUnsupportedAutomationVariables(["className", "reviewLink"]), /\{className\} and \{reviewLink\}.*Remove them/)

assert.equal(getAutomationTriggerValidationError({ trigger: "NOPE", segmentCount: 0, steps: [] }), "Unknown automation trigger")
assert.match(String(getAutomationTriggerValidationError({ trigger: "SEGMENT_JOINED", segmentCount: 0, steps: [] })), /at least one segment/)
assert.equal(getAutomationTriggerValidationError({ trigger: "SEGMENT_JOINED", segmentCount: 1, steps: [{ body: "Hi {firstName}" }] }), null)
assert.match(
  String(getAutomationTriggerValidationError({ trigger: "WELCOME", segmentCount: 0, steps: [{ body: "ok" }, { subject: "{className}" }] })),
  /^Step 2: \{className\}/
)

// --- filling variables in ------------------------------------------------------------------
const vars = { firstName: "Sarah", studioName: "Riverflow", bookingLink: "https://x.test/riverflow/book?a=1&b=2", className: null }
assert.equal(renderAutomationTemplate("Hi {firstName}, welcome to {{studioName}}", vars), "Hi Sarah, welcome to Riverflow", "the builder's {name} and the older {{name}} both fill in")
assert.equal(renderAutomationTemplate("See you at {className}.", vars), "See you at .", "a known variable with no value renders as nothing, never as raw text")
assert.equal(renderAutomationTemplate("a{color:red} {somethingElse} {{other}}", vars), "a{color:red} {somethingElse} {{other}}", "braces that are not variables are left alone")
assert.equal(
  renderAutomationTemplate('<a href="{bookingLink}">{firstName}</a>', { ...vars, firstName: "<b>Sa&ra</b>" }, { escapeHtml: true }),
  '<a href="https://x.test/riverflow/book?a=1&amp;b=2">&lt;b&gt;Sa&amp;ra&lt;/b&gt;</a>',
  "values are escaped inside HTML"
)

// --- each person's own refer a friend link (Nov 2026) ------------------------------------
for (const trigger of ["WELCOME", "BIRTHDAY", "CLIENT_INACTIVE", "CLASS_FOLLOWUP", "CREDITS_LOW", "SEGMENT_JOINED"]) {
  assert.deepEqual(findUnsupportedAutomationVariables(trigger, ["Pass it on: {referralLink}"]), [], `${trigger} can use the personal link`)
  assert.ok(!getAutomationVariableTokens(trigger).includes("{referralLink}"), `${trigger}: not a chip, it has its own button`)
  assert.ok(!getAutomationUrlVariableTokens(trigger).includes("{referralLink}"), `${trigger}: not a link chip either`)
}
assert.equal(
  getAutomationTriggerValidationError({ trigger: "BIRTHDAY", segmentCount: 0, steps: [{ body: "Bring a friend: {referralLink}" }] }),
  null,
  "an automation with the personal link can be saved",
)
assert.equal(renderAutomationTemplate("Share {referralLink}", {}), "Share ", "never the raw token (the worker skips the job before this)")
assert.equal(
  renderAutomationTemplate('<a href="{{referralLink}}">x</a>', { referralLink: "https://x.test/r/AVA7K2Q" }, { escapeHtml: true }),
  '<a href="https://x.test/r/AVA7K2Q">x</a>',
)

// --- wiring -------------------------------------------------------------------------------
const jobs = readSource("src/lib/automation-jobs.ts")
assert.match(jobs, /renderAutomationMessage\(\{/, "the job worker renders through the shared renderer")
assert.match(
  readSource("src/lib/marketing/automation-message.ts"),
  /renderAutomationTemplate\(input\.body, bodyVars\)/,
  "the shared automation message renderer fills variables with the shared template renderer"
)
assert.match(jobs, /"SIGNUP_NO_BOOKING",\s*\n\s*"SEGMENT_JOINED",/, "both new triggers are supported event triggers")
assert.match(jobs, /job\.trigger === "SIGNUP_NO_BOOKING" && \(await clientHasAnyBooking/, "a no-booking email is re-checked right before sending")
assert.match(jobs, /baseline: !automation\.segmentSyncedAt/, "people already in a segment are recorded, not emailed, on first switch-on")
assert.match(jobs, /runNewTriggerSafely\("signup-no-booking queue"/, "new triggers cannot break the sign-up hook")
assert.match(jobs, /REVIVABLE_CANCEL_REASONS/, "jobs cancelled only by a resync come back when re-queued")

for (const file of [
  "src/app/(dashboard)/studio/marketing/automations/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
]) {
  const source = readSource(file)
  assert.match(source, /availableVariables=\{availableVariables\}/, `${file} limits variables to the chosen trigger`)
  assert.match(source, /availableUrlVariables=\{availableUrlVariables\}/, `${file} limits link variables to the chosen trigger`)
  assert.match(source, /value: "SIGNUP_NO_BOOKING"/, `${file} offers the signed-up-no-booking trigger`)
  assert.match(source, /value: "SEGMENT_JOINED"/, `${file} offers the joins-a-segment trigger`)
  assert.match(source, /Days after sign-up/, `${file} has the sign-up wait setting`)
  assert.match(source, /needsSegment/, `${file} requires a segment for the joins-a-segment trigger`)
  assert.doesNotMatch(source, /Choose Trigger<\/p>/, `${file} no longer shows the Step 1 / 2 / 3 blocks`)
}

for (const file of ["src/app/api/studio/automations/route.ts", "src/app/api/studio/automations/[automationId]/route.ts"]) {
  assert.match(readSource(file), /getAutomationTriggerValidationError\(/, `${file} validates trigger variables on the server`)
}

const composer = readSource("src/components/studio/marketing-message-composer.tsx")
assert.match(composer, /onClick=\{\(\) => onChange\(\{ url: variable \}\)\}/, "a link chip replaces the button link instead of appending to it")
assert.doesNotMatch(composer, /\{\{reviewLink\}\}/, "the composer offers one brace style")
// "Insert personal link": its own section, apart from "Insert offer link", only when it is live.
assert.match(composer, /Each member&apos;s own refer a friend link/)
assert.match(composer, /Each person gets their own link to pass on\. When a friend uses it, they earn the reward\./)
assert.match(composer, /onClick=\{\(\) => onInsert\(REFERRAL_LINK_VARIABLE_TOKEN\)\}[\s\S]{0,40}Insert personal link/)
assert.equal((composer.match(/\{personalReferralLink \? \(/g) || []).length, 3, "text, email body and email blocks show it only when switched on")
assert.match(composer, /if \(block\.type === "button"\) \{\s*onChange\(\{ url: token \}\)/, "on a button it becomes the button's link")
assert.match(composer, /function OfferLinkToolbar[\s\S]*Insert offer link/, "the offer link row is unchanged")
for (const file of [
  "src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
]) {
  const source = readSource(file)
  assert.match(source, /const personalReferralLink = usePersonalReferralLinkAvailable\(\)/, `${file} asks whether refer a friend is live`)
  assert.equal(
    (source.match(/personalReferralLink=\{personalReferralLink\}/g) || []).length,
    (source.match(/offerLinks=\{offerLinks\}/g) || []).length,
    `${file} passes it to every editor that gets offer links`,
  )
}
assert.match(readSource("src/components/studio/ab-test-version-b.tsx"), /personalReferralLink=\{props\.personalReferralLink\}/)
assert.match(readSource("src/components/studio/use-personal-referral-link.ts"), /\/api\/studio\/referrals\?probe=live/)

for (const file of [
  "src/app/(dashboard)/studio/marketing/templates/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/templates/[templateId]/page.tsx",
]) {
  const source = readSource(file)
  assert.doesNotMatch(source, /setTemplate\(\{ \.\.\.template/, `${file} must update from the latest state; the composer reports body and html back-to-back`)
  assert.match(source, /buildPlainTextFromMarketingEmailBuilder\(builderDocument\)/, `${file} keeps the plain-text body in step with the builder`)
}

const cache = readSource("src/components/dashboard-api-cache.tsx")
assert.match(cache, /clearPersistedCache\(\)/, "a change clears the saved lists too, not just the in-memory ones")

console.log("Automation variables logic passed")

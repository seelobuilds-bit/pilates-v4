import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  getAutomationComposerPresets,
  getAutomationComposerUrlVariables,
  getAutomationComposerVariables,
  renderAutomationTemplate,
} from "../../src/lib/marketing/automation-template"

const rendered = renderAutomationTemplate(
  "Hi {firstName} / {{lastName}} — {className} on {{date}} at {time}",
  {
    firstName: "Ava",
    lastName: "Murphy",
    className: "Reformer Flow",
    date: "Thursday",
    time: "9:30 AM",
  }
)

assert.equal(
  rendered,
  "Hi Ava / Murphy — Reformer Flow on Thursday at 9:30 AM",
  "automation delivery should resolve both composer and legacy brace styles"
)

assert.deepEqual(
  getAutomationComposerVariables("WELCOME"),
  ["{{firstName}}", "{{lastName}}", "{{studioName}}", "{{bookingLink}}"],
  "welcome automations should expose only variables supplied by the welcome event"
)
assert.ok(
  getAutomationComposerVariables("CLASS_REMINDER").includes("{{className}}"),
  "class reminders should expose booking context"
)
assert.ok(
  !getAutomationComposerVariables("WELCOME").includes("{{className}}"),
  "welcome automations must not offer class variables they cannot resolve"
)
assert.ok(
  getAutomationComposerUrlVariables("REVIEW_REQUEST").includes("{{reviewLink}}"),
  "review requests should expose the review URL"
)
assert.ok(
  !getAutomationComposerUrlVariables("CLASS_FOLLOWUP").includes("{{reviewLink}}"),
  "ordinary class follow-ups must not expose a review URL without a review record"
)
assert.ok(
  getAutomationComposerVariables("WELCOME", { includeFormVariables: true }).includes("{{formLink}}"),
  "linked forms should expose their generated form URL"
)
assert.ok(
  getAutomationComposerPresets("CLIENT_INACTIVE").includes("winBack"),
  "inactive-client automations should retain the win-back preset"
)

const repoRoot = process.cwd()
const worker = readFileSync(path.join(repoRoot, "src/lib/automation-jobs.ts"), "utf8")
assert.match(worker, /renderAutomationTemplate\(job\.body, vars\)/, "automation jobs should use the shared renderer")
assert.match(worker, /bookingLink: buildStudioUrl/, "automation jobs should supply a real studio booking link")
assert.match(
  worker,
  /!\/\\\{\\\{\?formLink\\\}\\\}\?\//,
  "linked forms should not be appended twice when either supported brace style is used"
)
assert.match(
  worker,
  /date,[\s\S]*time,[\s\S]*classDate: date,[\s\S]*classTime: time/,
  "booking variables should support current and legacy date/time names"
)

for (const editor of [
  "src/app/(dashboard)/studio/marketing/automations/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
]) {
  const source = readFileSync(path.join(repoRoot, editor), "utf8")
  assert.match(source, /availableVariables=\{composerVariables\}/, `${editor} should scope message variables by trigger`)
  assert.match(source, /availableUrlVariables=\{composerUrlVariables\}/, `${editor} should scope URL variables by trigger`)
  assert.match(source, /availablePresets=\{composerPresets\}/, `${editor} should scope presets by trigger`)
}

console.log("Automation template logic passed")

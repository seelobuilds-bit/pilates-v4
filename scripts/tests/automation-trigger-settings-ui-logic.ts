import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

for (const file of [
  "src/app/(dashboard)/studio/marketing/automations/new/page.tsx",
  "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
] as const) {
  const source = readSource(file)
  const triggerLabelIndex = source.indexOf("<Label>Trigger</Label>")
  const triggerSettingIndex = source.indexOf("Trigger setting")
  const segmentPickerIndex = source.indexOf("<SegmentTargetPicker")
  const linkedFormIndex = source.indexOf("<Label>Linked Form / Waiver</Label>")

  assert.ok(triggerLabelIndex >= 0, `${file} should render the trigger control`)
  assert.ok(triggerSettingIndex > triggerLabelIndex, `${file} should render trigger-specific settings after the trigger control`)
  assert.ok(triggerSettingIndex < segmentPickerIndex, `${file} should show trigger-specific settings before segment targeting`)
  assert.ok(triggerSettingIndex < linkedFormIndex, `${file} should show trigger-specific settings before linked forms`)

  assert.match(source, /trigger === "REVIEW_REQUEST"/, `${file} should render review request frequency settings`)
  assert.match(source, /Send after every X completed classes/, `${file} should label completed-class milestone settings`)
  assert.match(source, /reviewRequestFrequency/, `${file} should persist review request frequency`)
  assert.match(source, /trigger === "CLASS_REMINDER"/, `${file} should render class reminder timing settings`)
  assert.match(source, /Hours before class/, `${file} should label class reminder timing`)
  assert.match(source, /trigger === "CLIENT_INACTIVE"/, `${file} should render inactive-client timing settings`)
  assert.match(source, /trigger === "MEMBERSHIP_EXPIRING"/, `${file} should render membership-expiry timing settings`)
}

console.log("Automation trigger settings UI logic passed")


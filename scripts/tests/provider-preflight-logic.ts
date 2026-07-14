import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const script = readFileSync(join(root, "scripts/provider-qa-preflight.mjs"), "utf8")
const qaMatrix = readFileSync(join(root, "docs/current-software-qa-matrix.md"), "utf8")
const signOff = readFileSync(join(root, "docs/sign-off-report.md"), "utf8")
const launchChecklist = readFileSync(join(root, "docs/launch-checklist.md"), "utf8")

const requiredMarkers = [
  "STRIPE_WEBHOOK_SECRET",
  "QA_STRIPE_CONNECTED_ACCOUNTS",
  "RYFT_SECRET_KEY",
  "NEXT_PUBLIC_RYFT_PUBLIC_KEY",
  "RYFT_WEBHOOK_SECRET",
  "QA_RYFT_HOSTED_SUBACCOUNTS",
  "QA_RYFT_PAYMENT_MATRIX_VERIFIED",
  "QA_RYFT_NO_DOUBLE_CHARGE_VERIFIED",
  "QA_RYFT_IOS_DEVICE_VERIFIED",
  "RESEND_WEBHOOK_SECRET",
  "QA_RESEND_DELIVERY_VERIFIED",
  "TWILIO_ACCOUNT_SID",
  "QA_TWILIO_SEND_REPLY_VERIFIED",
  "SUPABASE_SERVICE_ROLE_KEY",
  "QA_FORM_EVIDENCE_ARTIFACT_VERIFIED",
  "SOCIAL_INSTAGRAM_WEBHOOK_VERIFY_TOKEN",
  "SOCIAL_TIKTOK_CLIENT_KEY",
  "EXPO_PUSH_ACCESS_TOKEN",
  "QA_EXPO_PUSH_DEVICE_VERIFIED",
  "QA_SWIFT_PHYSICAL_DEVICE_VERIFIED",
  "QA_STAGING_BROWSER_ROLES_VERIFIED",
  "QA_PRODUCTION_24H_LOG_MONITORING_READY",
]

for (const marker of requiredMarkers) {
  assert.match(script, new RegExp(marker), `provider preflight should check ${marker}`)
}

assert.match(script, /--allow-blocked/, "provider preflight should support report-only runs")
assert.match(script, /Secrets are checked for presence only/, "provider preflight should not print secret values")
assert.match(script, /process\.exit\(1\)/, "strict provider preflight should fail when launch blockers remain")

assert.match(
  qaMatrix,
  /pnpm qa:provider-preflight/,
  "QA matrix should document the provider/device preflight command",
)
assert.match(
  signOff,
  /pnpm qa:provider-preflight/,
  "sign-off report should document the provider/device preflight command",
)
assert.match(
  launchChecklist,
  /pnpm qa:provider-preflight/,
  "launch checklist should include the provider/device preflight before deploy",
)

console.log("provider preflight logic passed")

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const audit = readFileSync(join(root, "docs/platform-completion-audit.md"), "utf8")
const qaMatrix = readFileSync(join(root, "docs/current-software-qa-matrix.md"), "utf8")
const signOff = readFileSync(join(root, "docs/sign-off-report.md"), "utf8")
const promptChecklist = readFileSync(
  join(root, "docs/platform-completion-prompt-artifact-checklist-2026-05-14.md"),
  "utf8",
)
const ciWorkflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8")

assert.match(audit, /Status: NOT COMPLETE\./, "completion audit should not imply launch completion")
assert.match(audit, /not a production sign-off/i, "completion audit should preserve production sign-off warning")
assert.match(audit, /PR: https:\/\/github\.com\/seelobuilds-bit\/pilates-v4\/pull\/185/, "audit should point at PR #185")

const namedDocs = [
  "docs/current-software-qa-matrix.md",
  "docs/plain-english-brain-dump-backlog.md",
  "docs/sign-off-report.md",
  "docs/sql-rollout-checklist.md",
  "docs/platform-completion-cluster-plan.md",
  "docs/mobile-private-apps.md",
  "docs/mobile-private-release-runbook.md",
  "docs/mobile-compliance-checklist.md",
  "docs/swift-ios-foundation.md",
  "docs/studio-branding-app-foundation.md",
  "docs/platform-completion-prompt-artifact-checklist-2026-05-14.md",
]

for (const docPath of namedDocs) {
  assert.match(audit, new RegExp(docPath.replaceAll("/", "\\/")), `audit should cover named doc ${docPath}`)
}

const requiredLocalGates = [
  "pnpm exec prisma validate",
  "pnpm db:verify:sql-rls",
  "pnpm qa:provider-preflight:report",
  "pnpm test:feature-gates",
  "pnpm test:multi-stripe-routing",
  "Reporting regression suite",
  "Mobile smoke suite",
  "Booking/payment/subscription tests",
  "Forms lifecycle/evidence tests",
  "Marketing/automation tests",
  "Store/payment tests",
  "pnpm typecheck",
  "pnpm --dir mobile typecheck",
  "pnpm lint",
  "pnpm --dir mobile lint",
  "pnpm build",
  "swift test",
  "swift build",
  "xcodebuild",
  "git diff --check",
]

for (const gate of requiredLocalGates) {
  assert.match(audit, new RegExp(gate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `audit should cover ${gate}`)
}

for (let phase = 1; phase <= 11; phase += 1) {
  assert.match(
    audit,
    new RegExp(`\\| ${phase} \\|`),
    `audit should include prompt phase ${phase} in the phase table`,
  )
}

const requiredBlockers = [
  "SQL/RLS rollout",
  "Provider/device preflight",
  "Stripe payments/webhooks",
  "Resend email",
  "Twilio SMS",
  "Instagram/TikTok",
  "Expo push",
  "React Native devices",
  "Swift devices",
  "Staging authenticated browser QA",
  "Production smoke",
]

for (const blocker of requiredBlockers) {
  assert.match(audit, new RegExp(blocker.replaceAll("/", "\\/")), `audit should list blocker ${blocker}`)
}

const requiredDirectories = ["mobile/", "ios-swift/", ".github/workflows/*", "package.json", "mobile/package.json"]
for (const marker of requiredDirectories) {
  assert.match(audit, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `audit should cover ${marker}`)
}

assert.match(
  qaMatrix,
  /Provider\/device QA preflight/,
  "QA matrix should include provider/device preflight evidence",
)
assert.match(
  signOff,
  /pnpm qa:provider-preflight:report/,
  "sign-off report should include provider/device preflight evidence",
)

const checklistRequiredMarkers = [
  "Phase 1: Platform Safety And Feature Visibility",
  "Phase 2: Booking, Schedule, Waitlist, Credits, Cancellation",
  "Phase 3: Clients, Profiles, Inbox, Communications",
  "Phase 4: Forms, Waivers, Signing, Legal Evidence",
  "Phase 5: Marketing, Reviews, Growth Academy, Social",
  "Phase 6: Store, Commerce, Products, Payments, Currency",
  "Phase 7: Multi-Stripe Accounts And Dual GBP/EUR Studio",
  "Phase 8: Reporting, Dashboard, Analytics, Leaderboards",
  "Phase 9: React Native / Expo",
  "Phase 10: Swift iOS",
  "Phase 11: HQ Onboarding And App Generation",
  "Double Stripe GBP/EUR live-certification",
  "two real connected Stripe accounts",
  "Northern Ireland/GBP",
  "Ireland/EUR",
  "Production SQL/RLS",
  "Production smoke and 24h logs",
]

for (const marker of checklistRequiredMarkers) {
  assert.match(
    promptChecklist,
    new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    `prompt checklist should cover ${marker}`,
  )
}

const requiredCiCommands = [
  "pnpm exec prisma validate",
  "git diff --check",
  "pnpm test:feature-gates",
  "pnpm test:currency",
  "pnpm test:multi-stripe-routing",
  "pnpm test:booking:flow-config",
  "pnpm test:booking:vault-embed",
  "pnpm test:cancellation:policy",
  "pnpm test:schedule:timezone",
  "pnpm test:waitlist:notifications",
  "pnpm test:forms:evidence",
  "pnpm test:forms:evidence-storage",
  "pnpm test:forms:audit",
  "pnpm test:public-request-security",
  "pnpm test:sql-rollout-coverage",
  "pnpm test:store:inventory-reservations",
  "pnpm test:booking:add-ons",
  "pnpm test:client-profile:communications",
  "pnpm test:inbox:conversations",
  "pnpm test:support-conversations",
  "pnpm test:growth-academy:registration",
  "pnpm test:teacher-reviews",
  "pnpm test:mobile-schedule-credit-booking",
  "pnpm test:mobile-marketing:segments",
  "pnpm test:mobile-invoice-gates",
  "pnpm test:provider-preflight",
  "pnpm test:platform-audit",
]

for (const command of requiredCiCommands) {
  assert.match(
    ciWorkflow,
    new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    `CI workflow should run ${command}`,
  )
}

console.log("platform completion audit logic passed")

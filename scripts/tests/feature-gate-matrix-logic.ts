import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

type FeatureKey =
  | "invoicesEnabled"
  | "classFlowsEnabled"
  | "reportsEnabled"
  | "teacherReportsEnabled"
  | "inboxEnabled"
  | "teacherInboxEnabled"
  | "marketingEnabled"
  | "communityEnabled"
  | "storeEnabled"
  | "leaderboardsEnabled"
  | "vaultEnabled"
  | "socialEnabled"
  | "formsEnabled"
  | "taskTrackerEnabled"

type DashboardGuardExpectation = {
  feature: FeatureKey
  route: string
}

type WorkspaceLinkExpectation = {
  feature: FeatureKey
  id: string
  role: "owner" | "teacher"
  route: string
}

type RequireStudioGateExpectation = {
  feature: FeatureKey
  file: string
  label: string
  mode: "requireStudioFeatureGate"
}

type ModuleAccessGateExpectation = {
  feature: FeatureKey
  file: string
  mode: "moduleAccess"
  status: 403 | 404
}

type HelperGateExpectation = {
  feature: FeatureKey
  file: string
  helper: string
  mode: "helper"
  status: 403 | 404
}

type SocialFeatureGateExpectation = {
  feature: "socialEnabled"
  file: string
  mode: "socialFeature"
}

type ApiGateExpectation =
  | RequireStudioGateExpectation
  | ModuleAccessGateExpectation
  | HelperGateExpectation
  | SocialFeatureGateExpectation

const repoRoot = process.cwd()
const sourceCache = new Map<string, string>()

const featureKeys: FeatureKey[] = [
  "invoicesEnabled",
  "classFlowsEnabled",
  "reportsEnabled",
  "teacherReportsEnabled",
  "inboxEnabled",
  "teacherInboxEnabled",
  "marketingEnabled",
  "communityEnabled",
  "storeEnabled",
  "leaderboardsEnabled",
  "vaultEnabled",
  "socialEnabled",
  "formsEnabled",
]

const studioFeatureGateKeys: FeatureKey[] = [
  "classFlowsEnabled",
  "reportsEnabled",
  "inboxEnabled",
  "marketingEnabled",
  "communityEnabled",
  "storeEnabled",
  "leaderboardsEnabled",
  "vaultEnabled",
  "socialEnabled",
  "formsEnabled",
  "taskTrackerEnabled",
]

const dashboardGuards: DashboardGuardExpectation[] = [
  { route: "src/app/(dashboard)/studio/class-flows/layout.tsx", feature: "classFlowsEnabled" },
  { route: "src/app/(dashboard)/studio/community/layout.tsx", feature: "communityEnabled" },
  { route: "src/app/(dashboard)/studio/leaderboards/layout.tsx", feature: "leaderboardsEnabled" },
  { route: "src/app/(dashboard)/studio/marketing/layout.tsx", feature: "marketingEnabled" },
  { route: "src/app/(dashboard)/studio/marketing/social/layout.tsx", feature: "socialEnabled" },
  { route: "src/app/(dashboard)/studio/reports/layout.tsx", feature: "reportsEnabled" },
  { route: "src/app/(dashboard)/studio/settings/forms/layout.tsx", feature: "formsEnabled" },
  { route: "src/app/(dashboard)/studio/store/layout.tsx", feature: "storeEnabled" },
  { route: "src/app/(dashboard)/studio/task-tracker/layout.tsx", feature: "taskTrackerEnabled" },
  { route: "src/app/(dashboard)/studio/vault/layout.tsx", feature: "vaultEnabled" },
  { route: "src/app/(dashboard)/teacher/class-flows/layout.tsx", feature: "classFlowsEnabled" },
  { route: "src/app/(dashboard)/teacher/community/layout.tsx", feature: "communityEnabled" },
  { route: "src/app/(dashboard)/teacher/inbox/layout.tsx", feature: "teacherInboxEnabled" },
  { route: "src/app/(dashboard)/teacher/leaderboards/layout.tsx", feature: "leaderboardsEnabled" },
  { route: "src/app/(dashboard)/teacher/reports/layout.tsx", feature: "teacherReportsEnabled" },
  { route: "src/app/(dashboard)/teacher/social/layout.tsx", feature: "socialEnabled" },
  { route: "src/app/(dashboard)/teacher/vault/layout.tsx", feature: "vaultEnabled" },
]

const workspaceLinks: WorkspaceLinkExpectation[] = [
  { role: "owner", id: "owner-invoices", route: "/(app)/invoices", feature: "invoicesEnabled" },
  { role: "owner", id: "owner-reports", route: "/(app)/reports", feature: "reportsEnabled" },
  { role: "owner", id: "owner-inbox", route: "/(app)/inbox", feature: "inboxEnabled" },
  { role: "owner", id: "owner-class-flows", route: "/(app)/class-flows", feature: "classFlowsEnabled" },
  { role: "owner", id: "owner-community", route: "/(app)/community", feature: "communityEnabled" },
  { role: "owner", id: "owner-marketing", route: "/(app)/marketing", feature: "marketingEnabled" },
  { role: "owner", id: "owner-leaderboards", route: "/(app)/leaderboards", feature: "leaderboardsEnabled" },
  { role: "owner", id: "owner-store", route: "/(app)/store", feature: "storeEnabled" },
  { role: "owner", id: "owner-vault", route: "/(app)/vault", feature: "vaultEnabled" },
  { role: "teacher", id: "teacher-invoices", route: "/(app)/invoices", feature: "invoicesEnabled" },
  { role: "teacher", id: "teacher-reports", route: "/(app)/reports", feature: "teacherReportsEnabled" },
  { role: "teacher", id: "teacher-class-flows", route: "/(app)/class-flows", feature: "classFlowsEnabled" },
  { role: "teacher", id: "teacher-inbox", route: "/(app)/inbox", feature: "teacherInboxEnabled" },
  { role: "teacher", id: "teacher-community", route: "/(app)/community", feature: "communityEnabled" },
  { role: "teacher", id: "teacher-leaderboards", route: "/(app)/leaderboards", feature: "leaderboardsEnabled" },
  { role: "teacher", id: "teacher-social", route: "/(app)/social", feature: "socialEnabled" },
  { role: "teacher", id: "teacher-vault", route: "/(app)/vault", feature: "vaultEnabled" },
]

const apiGates: ApiGateExpectation[] = [
  { mode: "helper", file: "src/lib/class-flows/access.ts", helper: "isClassFlowsFeatureEnabled", feature: "classFlowsEnabled", status: 404 },
  { mode: "helper", file: "src/app/api/class-flows/route.ts", helper: "isClassFlowsFeatureEnabled", feature: "classFlowsEnabled", status: 404 },
  { mode: "helper", file: "src/app/api/class-flows/[contentId]/route.ts", helper: "isClassFlowsFeatureEnabled", feature: "classFlowsEnabled", status: 404 },
  { mode: "helper", file: "src/app/api/class-flows/[contentId]/progress/route.ts", helper: "isClassFlowsFeatureEnabled", feature: "classFlowsEnabled", status: 404 },
  { mode: "helper", file: "src/app/api/studio/class-flows/admin/route.ts", helper: "isClassFlowsFeatureEnabled", feature: "classFlowsEnabled", status: 404 },
  { mode: "moduleAccess", file: "src/app/api/mobile/class-flows/route.ts", feature: "classFlowsEnabled", status: 403 },
  { mode: "moduleAccess", file: "src/app/api/mobile/class-flows/[contentId]/route.ts", feature: "classFlowsEnabled", status: 403 },
  { mode: "moduleAccess", file: "src/app/api/mobile/class-flows/[contentId]/progress/route.ts", feature: "classFlowsEnabled", status: 403 },

  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/reports/route.ts", feature: "reportsEnabled", label: "Reports" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/reports/integrity/route.ts", feature: "reportsEnabled", label: "Reports" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/website-analytics/route.ts", feature: "reportsEnabled", label: "Reports" },
  { mode: "moduleAccess", file: "src/app/api/mobile/reports/route.ts", feature: "reportsEnabled", status: 403 },
  { mode: "moduleAccess", file: "src/app/api/mobile/reports/route.ts", feature: "teacherReportsEnabled", status: 403 },

  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/messages/route.ts", feature: "inboxEnabled", label: "Inbox" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/messages/bulk/route.ts", feature: "inboxEnabled", label: "Inbox" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/booking/[subdomain]/inbox/route.ts", feature: "inboxEnabled", label: "Inbox" },
  { mode: "moduleAccess", file: "src/app/api/mobile/inbox/route.ts", feature: "inboxEnabled", status: 404 },
  { mode: "moduleAccess", file: "src/app/api/mobile/inbox/send/route.ts", feature: "inboxEnabled", status: 404 },
  { mode: "moduleAccess", file: "src/app/api/mobile/inbox/thread/route.ts", feature: "inboxEnabled", status: 404 },
  { mode: "moduleAccess", file: "src/app/api/mobile/inbox/route.ts", feature: "teacherInboxEnabled", status: 403 },
  { mode: "moduleAccess", file: "src/app/api/mobile/inbox/send/route.ts", feature: "teacherInboxEnabled", status: 403 },
  { mode: "moduleAccess", file: "src/app/api/mobile/inbox/thread/route.ts", feature: "teacherInboxEnabled", status: 403 },
  { mode: "moduleAccess", file: "src/app/api/mobile/inbox/clients/route.ts", feature: "inboxEnabled", status: 404 },
  { mode: "moduleAccess", file: "src/app/api/mobile/inbox/clients/route.ts", feature: "teacherInboxEnabled", status: 403 },
  { mode: "moduleAccess", file: "src/app/api/teacher/inbox/route.ts", feature: "teacherInboxEnabled", status: 403 },
  { mode: "moduleAccess", file: "src/app/api/teacher/messages/bulk/route.ts", feature: "teacherInboxEnabled", status: 403 },

  { mode: "helper", file: "src/app/api/mobile/invoices/route.ts", helper: "getMobileInvoicesFeatureBlock", feature: "invoicesEnabled", status: 404 },
  { mode: "helper", file: "src/app/api/mobile/invoices/[invoiceId]/route.ts", helper: "getMobileInvoicesFeatureBlock", feature: "invoicesEnabled", status: 404 },

  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/automations/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/automations/[automationId]/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/automations/[automationId]/sales/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/automations/test-send/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/campaigns/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/campaigns/[campaignId]/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/campaigns/[campaignId]/audience-preview/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/campaigns/test-send/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/campaigns/[campaignId]/sales/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/message-templates/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/message-templates/[templateId]/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/segments/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/segments/[segmentId]/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/segments/preview/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/segments/products/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/marketing/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/marketing/campaigns/[campaignId]/route.ts", feature: "marketingEnabled", label: "Marketing" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/marketing/automations/[automationId]/route.ts", feature: "marketingEnabled", label: "Marketing" },

  { mode: "requireStudioFeatureGate", file: "src/app/api/booking/[subdomain]/community-chat/route.ts", feature: "communityEnabled", label: "Community" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/community/route.ts", feature: "communityEnabled", label: "Community" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/vault/subscription/chat/route.ts", feature: "communityEnabled", label: "Community" },

  { mode: "requireStudioFeatureGate", file: "src/app/api/store/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/store/catalog/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/store/affiliates/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/store/connections/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/store/products/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/booking/[subdomain]/store/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/booking/[subdomain]/store/checkout/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/store/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/store/affiliates/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/store/affiliates/[affiliateLinkId]/route.ts", feature: "storeEnabled", label: "Store" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/store/products/[studioProductId]/route.ts", feature: "storeEnabled", label: "Store" },

  { mode: "requireStudioFeatureGate", file: "src/app/api/leaderboards/route.ts", feature: "leaderboardsEnabled", label: "Leaderboards" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/leaderboards/route.ts", feature: "leaderboardsEnabled", label: "Leaderboards" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/leaderboards/[leaderboardId]/route.ts", feature: "leaderboardsEnabled", label: "Leaderboards" },

  { mode: "requireStudioFeatureGate", file: "src/app/api/vault/courses/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/vault/courses/[courseId]/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/vault/courses/[courseId]/modules/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/lib/vault/course-editor-access.ts", feature: "vaultEnabled", label: "Vault" }, // [courseId]/modules/[moduleId]/route.ts gates through requireVaultCourseEditor
  { mode: "requireStudioFeatureGate", file: "src/lib/vault/course-editor-access.ts", feature: "vaultEnabled", label: "Vault" }, // [courseId]/modules/[moduleId]/lessons/route.ts gates through requireVaultCourseEditor
  { mode: "requireStudioFeatureGate", file: "src/app/api/vault/enrollments/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/vault/subscription/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/booking/[subdomain]/subscription-plans/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/vault/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/vault/courses/[courseId]/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/client-vault/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/client-vault/[courseId]/route.ts", feature: "vaultEnabled", label: "Vault" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/mobile/client-vault/[courseId]/progress/route.ts", feature: "vaultEnabled", label: "Vault" },

  { mode: "socialFeature", file: "src/app/api/mobile/social/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/mobile/social/flows/[flowId]/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/accounts/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/flows/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/flows/[flowId]/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/homework/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/messages/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/oauth/callback/[platform]/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/oauth/start/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/providers/status/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/tracking/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/training/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/training/modules/[moduleId]/comments/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/training/modules/[moduleId]/register/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/training/progress/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/trending/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/social-media/trending/video/route.ts", feature: "socialEnabled" },
  { mode: "socialFeature", file: "src/app/api/support/conversations/route.ts", feature: "socialEnabled" },

  { mode: "requireStudioFeatureGate", file: "src/app/api/forms/[token]/open/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/forms/[token]/evidence/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/forms/[token]/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/forms/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/forms/[templateId]/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/clients/[clientId]/forms/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/clients/[clientId]/forms/[templateId]/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/clients/[clientId]/forms/[templateId]/request/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/clients/[clientId]/forms/[templateId]/resend-copy/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/studio/clients/[clientId]/forms/[templateId]/submission/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/teacher/clients/[clientId]/forms/route.ts", feature: "formsEnabled", label: "Forms & Waivers" },

  { mode: "requireStudioFeatureGate", file: "src/app/api/task-tracker/route.ts", feature: "taskTrackerEnabled", label: "Task Tracker" },
  { mode: "requireStudioFeatureGate", file: "src/app/api/task-tracker/[id]/route.ts", feature: "taskTrackerEnabled", label: "Task Tracker" },
]

function readSource(file: string) {
  const absolutePath = path.join(repoRoot, file)
  assert.equal(existsSync(absolutePath), true, `Expected ${file} to exist`)

  let source = sourceCache.get(file)
  if (!source) {
    source = readFileSync(absolutePath, "utf8")
    sourceCache.set(file, source)
  }
  return source
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function assertIncludes(file: string, expected: string, message: string) {
  assert.ok(readSource(file).includes(expected), `${message} in ${file}`)
}

function assertMatches(file: string, pattern: RegExp, message: string) {
  assert.match(readSource(file), pattern, `${message} in ${file}`)
}

function assertKeyRegistryCoverage() {
  for (const key of featureKeys) {
    assertIncludes("src/modules/employees/module-access.ts", `${key}: boolean`, `${key} is declared in StudioModuleAccess`)
    assertIncludes("mobile/src/types/mobile.ts", `${key}: boolean`, `${key} is declared in MobileStudioAppFeatures`)
  }

  for (const key of studioFeatureGateKeys) {
    assertIncludes("src/lib/studio-feature-visibility.ts", `"${key}"`, `${key} is in the studio feature visibility key list`)
    assertIncludes("src/lib/feature-gates.ts", `| "${key}"`, `${key} is accepted by requireStudioFeatureGate`)
  }

  assertIncludes("src/lib/studio-feature-visibility.ts", "demoValue", "demo-specific feature visibility layer is supported")
  assertIncludes("src/modules/employees/module-access.ts", "demoFeatureVisibilityConfig", "module access applies demo-specific feature visibility")
  assertIncludes("src/app/api/hq/settings/route.ts", "demoFeatureVisibilityConfig", "HQ settings API exposes demo-specific feature visibility")
}

function assertDashboardGuards() {
  for (const guard of dashboardGuards) {
    assertIncludes(guard.route, "requireDashboardFeature", `${guard.route} uses the dashboard feature guard`)
    assertIncludes(guard.route, `requireDashboardFeature("${guard.feature}")`, `${guard.route} guards ${guard.feature}`)
  }
}

function assertWorkspaceLinks() {
  const file = "mobile/src/lib/workspace-links.ts"
  for (const link of workspaceLinks) {
    assertMatches(
      file,
      new RegExp(
        `\\{[^}]*id: "${escapeRegex(link.id)}"[^}]*nativeRoute: "${escapeRegex(link.route)}"[^}]*featureKey: "${link.feature}"[^}]*\\}`
      ),
      `${link.role} workspace link ${link.id} maps ${link.route} to ${link.feature}`
    )
  }

  assertIncludes(file, "visibility[feature.featureKey] !== false", "workspace feature links are filtered by feature visibility")
}

function assertApiGates() {
  for (const gate of apiGates) {
    if (gate.mode === "requireStudioFeatureGate") {
      assertIncludes(gate.file, "requireStudioFeatureGate", `${gate.file} imports or calls requireStudioFeatureGate`)
      assertIncludes(gate.file, `"${gate.feature}"`, `${gate.file} gates ${gate.feature}`)
      assertIncludes(gate.file, `"${gate.label}"`, `${gate.file} exposes the expected disabled-feature label`)
      continue
    }

    if (gate.mode === "helper") {
      assertIncludes(gate.file, gate.helper, `${gate.file} uses ${gate.helper}`)
      if (gate.file === "src/lib/class-flows/access.ts") {
        assertIncludes(gate.file, `modules.${gate.feature}`, `${gate.helper} resolves ${gate.feature}`)
      } else if (gate.helper === "getMobileInvoicesFeatureBlock") {
        assertIncludes("src/lib/mobile-invoice-access.ts", `moduleAccess.${gate.feature}`, `${gate.helper} resolves ${gate.feature}`)
        assertIncludes("src/lib/mobile-invoice-access.ts", `status: ${gate.status}`, `${gate.helper} returns ${gate.status} when ${gate.feature} is disabled`)
      } else {
        assertIncludes(gate.file, `status: ${gate.status}`, `${gate.file} returns ${gate.status} when ${gate.feature} is disabled`)
      }
      continue
    }

    if (gate.mode === "socialFeature") {
      assertIncludes(gate.file, "requireSocialFeatureGate", `${gate.file} uses the social feature gate`)
      assertIncludes("src/lib/social/feature-gate.ts", "moduleAccess.socialEnabled", "social feature gate resolves socialEnabled")
      continue
    }

    assertMatches(
      gate.file,
      new RegExp(`\\b(?:moduleAccess|modules)\\.${gate.feature}\\b`),
      `${gate.file} checks ${gate.feature}`
    )
    assertIncludes(gate.file, `status: ${gate.status}`, `${gate.file} returns ${gate.status} when ${gate.feature} is disabled`)
  }
}

function assertTeacherInboxSocialGate() {
  const file = "src/app/(dashboard)/teacher/inbox/page.tsx"
  assertIncludes(file, "const [socialEnabled, setSocialEnabled] = useState(true)", "teacher inbox tracks social feature visibility")
  assertIncludes(file, "moduleData?.socialEnabled !== false", "teacher inbox reads socialEnabled from module access")
  assertIncludes(file, "setInboxTab(\"messages\")", "teacher inbox leaves the social tab when social is disabled")
  assertIncludes(file, "{socialEnabled ? (", "teacher inbox hides the social tab when social is disabled")
  assertIncludes(file, "inboxTab === \"social\" && socialEnabled", "teacher inbox avoids fetching social conversations when social is disabled")
}

function assertHqOnlyTaskTrackerVisibility() {
  assertIncludes("src/lib/studio-feature-visibility.ts", 'HQ_ONLY_STUDIO_FEATURE_VISIBILITY_FIELDS = ["taskTrackerEnabled"]', "task tracker visibility is HQ-only")
  assertIncludes("src/app/api/studio/settings/route.ts", "preserveHqOnlyFeatureVisibility(", "studio settings keep CURRENT's task tracker decision")
  assertIncludes("src/modules/employees/module-access.ts", "taskTrackerEnabled: boolean", "taskTrackerEnabled is declared in StudioModuleAccess")
  assertIncludes("src/components/layout/sidebar.tsx", 'if (link.href === "/studio/task-tracker") return moduleAccess.taskTrackerEnabled', "sidebar hides the task tracker link when disabled")
  assertIncludes("src/app/(dashboard)/hq/studios/[studioId]/page.tsx", '"taskTrackerEnabled"', "HQ studio page can switch the task tracker per studio")
  assertIncludes("src/app/(dashboard)/hq/settings/page.tsx", '"taskTrackerEnabled"', "HQ settings can switch the task tracker globally")
}

function assertTeacherStatsDashboardFallback() {
  const file = "src/app/api/teacher/stats/route.ts"
  const source = readSource(file)
  assertIncludes(file, "moduleAccess.teacherReportsEnabled", "teacher stats keeps report calculations behind teacherReportsEnabled")
  assert.ok(
    !source.includes("Reports are not available") && !source.includes("status: 403"),
    "teacher stats must keep dashboard schedule/basic data available when teacher reports are hidden"
  )
}

console.log("\n=== Feature Gate Matrix Coverage ===")
assertKeyRegistryCoverage()
console.log(`PASS feature key registries cover ${featureKeys.length} launch-safety keys`)

assertDashboardGuards()
console.log(`PASS dashboard route guards cover ${dashboardGuards.length} studio/teacher routes`)

assertWorkspaceLinks()
console.log(`PASS mobile workspace links cover ${workspaceLinks.length} gated owner/teacher links`)

assertApiGates()
console.log(`PASS API gate metadata covers ${apiGates.length} local route/helper checks`)

assertTeacherInboxSocialGate()
console.log("PASS teacher inbox hides social surfaces when social is disabled")

assertTeacherStatsDashboardFallback()
console.log("PASS teacher stats keeps dashboard schedule data available when reports are disabled")

assertHqOnlyTaskTrackerVisibility()
console.log("PASS task tracker visibility is switched by CURRENT only and hides the studio page, link and API")

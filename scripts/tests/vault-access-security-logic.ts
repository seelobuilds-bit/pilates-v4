import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  currentVaultSubscriptionAccessWhere,
  hasCurrentVaultSubscriptionAccess,
  isVaultBillingInterval,
  sessionCanOwnVaultAudience,
  visibleVaultSubscriptionsWhere,
  vaultPlanCurrency,
  vaultPlanPriceForInterval,
} from "../../src/lib/vault-access"

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

const now = new Date("2026-08-04T12:00:00.000Z")
assert.equal(
  hasCurrentVaultSubscriptionAccess(
    { status: "active", currentPeriodEnd: new Date("2026-08-04T12:00:01.000Z") },
    now
  ),
  true
)
assert.equal(
  hasCurrentVaultSubscriptionAccess(
    { status: "active", currentPeriodEnd: new Date("2026-08-04T12:00:00.000Z") },
    now
  ),
  false,
  "active status must not grant access at or after period end"
)
assert.equal(
  hasCurrentVaultSubscriptionAccess(
    { status: "cancelled", currentPeriodEnd: new Date("2026-08-04T12:00:01.000Z") },
    now
  ),
  true,
  "scheduled cancellation keeps access only through its paid period"
)
assert.equal(
  hasCurrentVaultSubscriptionAccess(
    { status: "past_due", currentPeriodEnd: new Date("2026-09-04T12:00:00.000Z") },
    now
  ),
  true,
  "a billing problem must not revoke an already-paid Vault period"
)
assert.deepEqual(currentVaultSubscriptionAccessWhere(now), {
  status: {
    in: [
      "active",
      "cancelled",
      "past_due",
      "paused",
      "authentication_required",
      "payment_method_required",
      "manual_review",
      "broken",
    ],
  },
  currentPeriodEnd: { gt: now },
})
assert.deepEqual(visibleVaultSubscriptionsWhere(), {
  status: {
    in: [
      "active",
      "cancelled",
      "past_due",
      "paused",
      "authentication_required",
      "payment_method_required",
      "manual_review",
      "broken",
      "unpaid",
    ],
  },
})

assert.equal(
  sessionCanOwnVaultAudience(
    { role: "TEACHER", studioId: "studio_1", teacherId: "teacher_1" },
    "TEACHERS"
  ),
  true
)
assert.equal(
  sessionCanOwnVaultAudience(
    { role: "TEACHER", studioId: "studio_1", teacherId: "teacher_1" },
    "STUDIO_OWNERS"
  ),
  false
)
assert.equal(
  sessionCanOwnVaultAudience({ role: "OWNER", studioId: "studio_1" }, "STUDIO_OWNERS"),
  true
)
assert.equal(sessionCanOwnVaultAudience({ role: "OWNER", studioId: "studio_1" }, "TEACHERS"), false)
assert.equal(isVaultBillingInterval("quarterly"), true)
assert.equal(isVaultBillingInterval("weekly"), false)
assert.equal(
  vaultPlanPriceForInterval(
    { monthlyPrice: 10, quarterlyPrice: 25, yearlyPrice: 90 },
    "quarterly"
  ),
  25
)

const dashboardEnrollment = readSource("src/app/api/vault/enrollments/route.ts")
const clientEnrollment = readSource(
  "src/app/api/booking/[subdomain]/vault/enrollments/route.ts"
)
const subscriptionRoute = readSource("src/app/api/vault/subscription/route.ts")
const publicCourseUi = readSource(
  "src/app/(booking)/[subdomain]/vault/[slug]/page.tsx"
)
const teacherCourseUi = readSource(
  "src/app/(dashboard)/teacher/vault/[courseId]/page.tsx"
)
const courseDetail = readSource("src/app/api/vault/courses/[courseId]/route.ts")

assert.match(
  dashboardEnrollment,
  /session\.user\.studioId !== course\.studioId[\s\S]*sessionCanOwnVaultAudience[\s\S]*course\.pricingType !== "FREE"[\s\S]*No enrollment was created/,
  "dashboard enrollment must enforce tenant, audience, and free-only enrollment before writing"
)
assert.doesNotMatch(
  dashboardEnrollment,
  /paymentInfo/,
  "the server must never trust browser-authored Vault payment information"
)
assert.match(
  clientEnrollment,
  /pricingType: "FREE"[\s\S]*audience: \{ in: \["CLIENTS", "ALL"\] \}/,
  "client enrollment must be studio-scoped, published, free, and client-audience only"
)
assert.match(clientEnrollment, /pg_advisory_xact_lock[\s\S]*vaultEnrollment\.findFirst/)
assert.doesNotMatch(clientEnrollment, /paymentInfo|transactionId: [`'"](?:demo|teacher)/)

for (const source of [publicCourseUi, teacherCourseUi]) {
  assert.doesNotMatch(source, /paymentInfo|demo_\$\{Date\.now|teacher_\$\{Date\.now/)
  assert.match(source, /course\.pricingType !== "FREE"/)
  assert.match(source, /Paid(?: course)? checkout (?:is )?unavailable/i)
}

assert.match(
  subscriptionRoute,
  /session\.user\.studioId !== plan\.studioId[\s\S]*sessionCanOwnVaultAudience[\s\S]*selectedPrice !== 0[\s\S]*Paid subscriptions require provider-verified checkout/,
  "direct plan subscription must reject cross-tenant, wrong-audience, and paid bypasses"
)
assert.match(
  subscriptionRoute,
  /ownedCourse[\s\S]*studioId: session\.user\.studioId[\s\S]*where: \{ id: ownedCourse\.id \}/,
  "course subscription toggles must be tenant-owned"
)

const currentAccessRoutes = [
  "src/app/api/vault/courses/[courseId]/route.ts",
  "src/app/api/vault/subscription/route.ts",
  "src/app/api/vault/subscription/chat/route.ts",
  "src/app/api/booking/[subdomain]/my-courses/route.ts",
  "src/app/api/booking/[subdomain]/community-chat/route.ts",
  "src/app/api/mobile/client-vault/route.ts",
  "src/app/api/mobile/client-vault/[courseId]/route.ts",
]
for (const path of currentAccessRoutes) {
  assert.match(
    readSource(path),
    /currentVaultSubscriptionAccessWhere/,
    `${path} must require an unexpired current Vault period`
  )
}
assert.match(
  readSource("src/app/api/booking/[subdomain]/my-subscriptions/route.ts"),
  /visibleVaultSubscriptionsWhere/,
  "billing-problem subscriptions must stay visible without being treated as current access"
)

// Since Nov 2026 the redaction lives in one helper (src/lib/vault/member-lesson-view.ts).
assert.match(
  courseDetail,
  /course\.pricingType === "FREE"[\s\S]*hasProtectedContentAccess[\s\S]*toMemberVaultLesson\(lesson, \{ locked: !hasProtectedContentAccess && !lesson\.isPreview \}\)/,
  "non-free course files must be redacted without verified staff/subscription access"
)
assert.match(
  readSource("src/lib/vault/member-lesson-view.ts"),
  /if \(options\.locked\) \{[\s\S]*videoUrl = null[\s\S]*pdfUrl = null[\s\S]*textContent = null[\s\S]*resources = \[\]/,
  "the member lesson view empties a locked lesson's files"
)
assert.match(
  courseDetail,
  /expiresAt: activeSubscription\.currentPeriodEnd[\s\S]*subscriptionId: activeSubscription\.id/,
  "subscription-created progress enrollment must expire with its source subscription"
)

// A plan saved without a currency is charged in the studio's own currency, never a USD default.
assert.equal(vaultPlanCurrency(undefined, "eur"), "EUR")
assert.equal(vaultPlanCurrency(undefined, "gbp"), "GBP")
assert.equal(vaultPlanCurrency("", "eur"), "EUR")
assert.equal(vaultPlanCurrency("gbp", "eur"), "GBP")
assert.equal(vaultPlanCurrency("not a currency", "eur"), "EUR")
assert.equal(vaultPlanCurrency(undefined, null), "USD")
const vaultPlanRouteSource = readSource("src/app/api/vault/subscription/route.ts")
assert.doesNotMatch(vaultPlanRouteSource, /currency \|\| "USD"/, "Vault plans must not fall back to USD when saved")
assert.match(vaultPlanRouteSource, /vaultPlanCurrency\(currency, studio\?\.stripeCurrency\)/, "Vault plans are saved in the studio's currency")
const memberAccountSource = readSource("src/app/(booking)/[subdomain]/account/page.tsx")
assert.doesNotMatch(memberAccountSource, />\$\{plan\.(monthlyPrice|yearlyPrice)\}/, "member Vault plan cards must show the plan's own currency symbol")

console.log("Vault access security logic tests passed")

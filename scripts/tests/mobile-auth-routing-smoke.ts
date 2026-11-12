import { isAllowedAppRoute, isVisibleAppRoute, parseRequestedAppRoute, resolveActiveAppRouteRedirect, resolvePostLoginRoute } from "../../mobile/src/lib/auth-routing"
import type { MobileStudioAppFeatures } from "../../mobile/src/types/mobile"

let passed = 0
let failed = 0

function assertEqual(name: string, actual: unknown, expected: unknown) {
  if (actual === expected) {
    console.log(`PASS ${name} -> ${String(actual)}`)
    passed += 1
    return
  }

  console.log(`FAIL ${name} expected ${String(expected)} but got ${String(actual)}`)
  failed += 1
}

console.log("\n=== Mobile Auth Routing Smoke ===")

const allFeaturesOn: MobileStudioAppFeatures = {
  invoicesEnabled: true,
  employeesEnabled: true,
  timeOffEnabled: true,
  teacherInboxEnabled: true,
  inboxEnabled: true,
  teacherReportsEnabled: true,
  classFlowsEnabled: true,
  reportsEnabled: true,
  marketingEnabled: true,
  communityEnabled: true,
  vaultEnabled: true,
  storeEnabled: true,
  leaderboardsEnabled: true,
  socialEnabled: true,
  formsEnabled: true,
}

const allFeaturesOff: MobileStudioAppFeatures = {
  ...allFeaturesOn,
  teacherInboxEnabled: false,
  inboxEnabled: false,
  teacherReportsEnabled: false,
  classFlowsEnabled: false,
  reportsEnabled: false,
  marketingEnabled: false,
  communityEnabled: false,
  vaultEnabled: false,
  storeEnabled: false,
  leaderboardsEnabled: false,
  socialEnabled: false,
}

assertEqual("allowlist accepts inbox", isAllowedAppRoute("/(app)/inbox"), true)
assertEqual("allowlist accepts client plans", isAllowedAppRoute("/(app)/plans"), true)
assertEqual("allowlist rejects unknown route", isAllowedAppRoute("/(app)/unknown"), false)
assertEqual("parse default section", parseRequestedAppRoute(["(app)", "index"]), "/(app)")
assertEqual("parse valid section", parseRequestedAppRoute(["(app)", "reports"]), "/(app)/reports")
assertEqual("parse invalid section", parseRequestedAppRoute(["(app)", "bad"]), "/(app)")
assertEqual(
  "parse disabled report section falls home",
  parseRequestedAppRoute(["(app)", "reports"], { role: "OWNER", features: allFeaturesOff }),
  "/(app)"
)
assertEqual(
  "active disabled direct app route redirects home",
  resolveActiveAppRouteRedirect(["(app)", "reports"], { role: "OWNER", features: allFeaturesOff }),
  "/(app)"
)
assertEqual(
  "active visible direct app route stays put",
  resolveActiveAppRouteRedirect(["(app)", "reports"], { role: "OWNER", features: allFeaturesOn }),
  null
)
assertEqual("active unknown direct app route redirects home", resolveActiveAppRouteRedirect(["(app)", "unknown"]), "/(app)")
assertEqual("active home route does not redirect", resolveActiveAppRouteRedirect(["(app)", "index"]), null)
assertEqual("auth route does not redirect as app route", resolveActiveAppRouteRedirect(["(auth)", "login"]), null)
assertEqual(
  "teacher report route uses teacher report flag",
  isVisibleAppRoute("/(app)/reports", { role: "TEACHER", features: { ...allFeaturesOff, teacherReportsEnabled: true } }),
  true
)
assertEqual(
  "teacher inbox route uses teacher inbox flag",
  isVisibleAppRoute("/(app)/inbox", { role: "TEACHER", features: { ...allFeaturesOff, teacherInboxEnabled: true } }),
  true
)
assertEqual("client cannot route to clients list", isVisibleAppRoute("/(app)/people", { role: "CLIENT", features: allFeaturesOn }), false)
assertEqual("client can route to plans", isVisibleAppRoute("/(app)/plans", { role: "CLIENT", features: allFeaturesOn }), true)
assertEqual("owner cannot route to client plans", isVisibleAppRoute("/(app)/plans", { role: "OWNER", features: allFeaturesOn }), false)
assertEqual("client can route to native store when enabled", isVisibleAppRoute("/(app)/store", { role: "CLIENT", features: allFeaturesOn }), true)
assertEqual("client store route follows store flag", isVisibleAppRoute("/(app)/store", { role: "CLIENT", features: allFeaturesOff }), false)
assertEqual("client vault route follows vault flag", isVisibleAppRoute("/(app)/vault", { role: "CLIENT", features: allFeaturesOff }), false)
assertEqual("allowlist accepts refer a friend", isAllowedAppRoute("/(app)/refer-a-friend"), true)
assertEqual("client can route to refer a friend", isVisibleAppRoute("/(app)/refer-a-friend", { role: "CLIENT", features: allFeaturesOn }), true)
assertEqual("teacher cannot route to refer a friend", isVisibleAppRoute("/(app)/refer-a-friend", { role: "TEACHER", features: allFeaturesOn }), false)
assertEqual("owner cannot route to refer a friend", isVisibleAppRoute("/(app)/refer-a-friend", { role: "OWNER", features: allFeaturesOn }), false)
assertEqual(
  "owner on refer a friend redirects home",
  resolveActiveAppRouteRedirect(["(app)", "refer-a-friend"], { role: "OWNER", features: allFeaturesOn }),
  "/(app)"
)
assertEqual("allowlist accepts add a receipt", isAllowedAppRoute("/(app)/add-receipt"), true)
assertEqual("owner can route to add a receipt", isVisibleAppRoute("/(app)/add-receipt", { role: "OWNER", features: allFeaturesOn }), true)
assertEqual("owner add a receipt follows reports flag", isVisibleAppRoute("/(app)/add-receipt", { role: "OWNER", features: allFeaturesOff }), false)
assertEqual("teacher cannot route to add a receipt", isVisibleAppRoute("/(app)/add-receipt", { role: "TEACHER", features: allFeaturesOn }), false)
assertEqual("client cannot route to add a receipt", isVisibleAppRoute("/(app)/add-receipt", { role: "CLIENT", features: allFeaturesOn }), false)
assertEqual(
  "client on add a receipt redirects home",
  resolveActiveAppRouteRedirect(["(app)", "add-receipt"], { role: "CLIENT", features: allFeaturesOn }),
  "/(app)"
)
assertEqual(
  "parse client plans direct route stays plans",
  parseRequestedAppRoute(["(app)", "plans"], { role: "CLIENT", features: allFeaturesOn }),
  "/(app)/plans"
)
assertEqual(
  "active client plans route stays put",
  resolveActiveAppRouteRedirect(["(app)", "plans"], { role: "CLIENT", features: allFeaturesOn }),
  null
)

assertEqual(
  "resolve prefers push route",
  resolvePostLoginRoute({ pendingPushRoute: "/(app)/inbox", postLoginRoute: "/(app)/reports" }),
  "/(app)/inbox"
)
assertEqual(
  "resolve falls back to post-login route",
  resolvePostLoginRoute({ pendingPushRoute: null, postLoginRoute: "/(app)/reports" }),
  "/(app)/reports"
)
assertEqual(
  "resolve skips disabled pending route",
  resolvePostLoginRoute({ pendingPushRoute: "/(app)/inbox", postLoginRoute: "/(app)/profile", role: "OWNER", features: allFeaturesOff }),
  "/(app)/profile"
)
assertEqual("resolve defaults home", resolvePostLoginRoute({ pendingPushRoute: null, postLoginRoute: null }), "/(app)")

console.log("\n--- Mobile Auth Routing Summary ---")
console.log(`Passed: ${passed}`)
console.log(`Failed: ${failed}`)

if (failed > 0) {
  process.exitCode = 1
}

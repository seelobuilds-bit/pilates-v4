import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// The studio dashboard must never show hours-old figures. On 23 Sep 2026
// Reformed's "Today" showed 300 while a custom range for the same day showed
// 429: the server's time-based cache served its last saved "Today" value first,
// and the browser kept an instant preview for six hours.
const root = process.cwd()
const page = readFileSync(join(root, "src/app/(dashboard)/studio/page.tsx"), "utf8")
// The browser preview lives in the bookkeeping both looks of the home page share (29 Nov 2026).
const view = readFileSync(join(root, "src/components/studio/use-dashboard-controls.ts"), "utf8")
for (const look of ["DashboardView.tsx", "DashboardHome.tsx"]) {
  const source = readFileSync(join(root, "src/components/studio", look), "utf8")
  assert.match(source, /useDashboardControls\(/, `${look} uses the shared bookkeeping`)
  assert.doesNotMatch(source, /DASHBOARD_STATE_CACHE/, `${look} keeps no preview of its own`)
}

assert.match(page, /_freshnessMinute: number/, "the server cache key includes the current minute")
assert.match(page, /Math\.floor\(now\.getTime\(\) \/ 60_000\)/, "the page passes the current minute")
const cacheCall = page.slice(page.indexOf("getCachedStudioDashboardSnapshot("), page.indexOf("getStudioModuleAccess(studioId)"))
assert.ok(cacheCall.includes("Math.floor(now.getTime() / 60_000)"), "the minute is passed to the cached snapshot")

const maxAge = view.match(/DASHBOARD_STATE_CACHE_MAX_AGE_MS = ([^\n]+)/)?.[1] || ""
const maxAgeMs = Function(`return ${maxAge.replace(/_/g, "")}`)() as number
assert.ok(maxAgeMs <= 5 * 60_000, "the browser preview is at most five minutes old")

console.log("dashboard freshness logic: ok")

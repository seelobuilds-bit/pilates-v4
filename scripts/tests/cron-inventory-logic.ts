import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const inventory = readFileSync(path.join(repoRoot, "docs/operational-cron-inventory.md"), "utf8")
const vercel = JSON.parse(readFileSync(path.join(repoRoot, "vercel.json"), "utf8")) as {
  crons?: Array<{ path: string; schedule: string }>
}

const expectedRoutes = [
  "/api/cron/automations",
  "/api/cron/leaderboards",
  "/api/cron/review-requests",
  "/api/cron/social-hooks",
  "/api/cron/social-trending-ingest",
]

for (const route of expectedRoutes) {
  const routeFile = path.join(repoRoot, "src/app", route, "route.ts")
  assert.equal(existsSync(routeFile), true, `${route} should have a route handler`)
  assert.match(inventory, new RegExp(route.replaceAll("/", "\\/")), `${route} should be listed in the cron inventory`)
}

const scheduledRoutes = new Map((vercel.crons || []).map((cron) => [cron.path, cron.schedule]))
assert.equal(scheduledRoutes.get("/api/cron/leaderboards"), "0 0 * * *")
assert.equal(scheduledRoutes.get("/api/cron/social-trending-ingest"), "5 0 * * *")
assert.equal(scheduledRoutes.get("/api/cron/social-hooks"), "15 0 * * *")
assert.equal(scheduledRoutes.get("/api/cron/review-requests"), "30 0 * * *")
assert.equal(
  scheduledRoutes.has("/api/cron/automations"),
  false,
  "automation cron should remain explicitly documented as externally scheduled/manual unless vercel.json changes"
)

assert.match(inventory, /CRON_SECRET/, "cron inventory should document CRON_SECRET")
assert.match(inventory, /AUTOMATION_WORKER_SECRET/, "cron inventory should document automation worker secret")
assert.match(inventory, /non-2xx cron response/, "cron inventory should include launch monitoring expectations")

console.log("Cron inventory logic passed")

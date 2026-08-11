import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const inventory = readFileSync(path.join(repoRoot, "docs/operational-cron-inventory.md"), "utf8")
const rebillingSource = readFileSync(path.join(repoRoot, "src/lib/client-booking-plans.ts"), "utf8")
const automationWorkerSource = readFileSync(
  path.join(repoRoot, "src/app/api/internal/automations/run/route.ts"),
  "utf8"
)
const providerWorkerSource = readFileSync(
  path.join(repoRoot, "src/app/api/cron/provider-webhooks/route.ts"),
  "utf8"
)
const envExample = readFileSync(path.join(repoRoot, ".env.example"), "utf8")
const vercel = JSON.parse(readFileSync(path.join(repoRoot, "vercel.json"), "utf8")) as {
  crons?: Array<{ path: string; schedule: string }>
}

const expectedRoutes = [
  "/api/cron/automations",
  "/api/cron/campaigns",
  "/api/cron/leaderboards",
  "/api/cron/provider-webhooks",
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
  scheduledRoutes.get("/api/cron/automations"),
  "*/5 * * * *",
  "automation cron should run frequently enough for exact-time membership rebilling"
)
assert.equal(
  scheduledRoutes.get("/api/cron/campaigns"),
  "*/5 * * * *",
  "campaign cron should run frequently enough to recover due durable deliveries"
)
assert.equal(
  scheduledRoutes.get("/api/cron/provider-webhooks"),
  "*/5 * * * *",
  "provider webhooks and outcome reconciliation must run frequently"
)

assert.match(inventory, /CRON_SECRET/, "cron inventory should document CRON_SECRET")
assert.match(inventory, /AUTOMATION_WORKER_SECRET/, "cron inventory should document automation worker secret")
assert.match(inventory, /INTERNAL_REBILLING_ENABLED/, "cron inventory should document the internal rebilling enable switch")
assert.match(inventory, /INTERNAL_REBILLING_DISABLED_STUDIOS/, "cron inventory should document studio-level rebilling exclusions")
assert.match(envExample, /INTERNAL_REBILLING_ENABLED="false"/, ".env.example should default internal rebilling to disabled")
assert.match(
  envExample,
  /PAYMENT_PROVIDER_INFRASTRUCTURE_ENABLED="false"/,
  ".env.example should default provider-table workers and webhook ingress to disabled"
)
for (const source of [automationWorkerSource, providerWorkerSource]) {
  assert.match(source, /providerPaymentInfrastructureEnabled\(\)/)
  assert.match(source, /PAYMENT_PROVIDER_INFRASTRUCTURE_DISABLED/)
}
assert.match(envExample, /INTERNAL_REBILLING_DISABLED_STUDIOS="reformed"/, ".env.example should keep Reformed excluded by default")
assert.match(rebillingSource, /process\.env\.INTERNAL_REBILLING_ENABLED !== "true"/, "membership rebilling should be opt-in")
assert.match(rebillingSource, /configured === undefined \? "reformed"/, "Reformed should be excluded by default when disabled-studios env is unset")
assert.match(inventory, /non-2xx cron response/, "cron inventory should include launch monitoring expectations")

console.log("Cron inventory logic passed")

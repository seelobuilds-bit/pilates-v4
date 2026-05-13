import assert from "node:assert/strict"
import {
  applyReportPerformanceHeaders,
  createReportPerformanceTimer,
  formatReportServerTiming,
  reportPerformanceLogPayload,
  timeReportStep,
  totalReportDurationMs,
} from "../../src/lib/reporting/report-performance"

let now = 1000
const timer = createReportPerformanceTimer(() => now)

async function main() {
  const value = await timeReportStep(timer, "load:data", async () => {
    now += 42
    return "loaded"
  })
  assert.equal(value, "loaded")

  await timeReportStep(timer, "build report", async () => {
    now += 18
  })
  now += 5

  assert.deepEqual(timer.entries, [
    { name: "load:data", durationMs: 42 },
    { name: "build report", durationMs: 18 },
  ])
  assert.equal(totalReportDurationMs(timer), 65)
  assert.equal(
    formatReportServerTiming(timer.entries),
    "load_data;dur=42, build_report;dur=18"
  )

  const response = new Response(JSON.stringify({ ok: true }))
  applyReportPerformanceHeaders(response, timer)
  assert.equal(response.headers.get("Server-Timing"), "load_data;dur=42, build_report;dur=18, total;dur=65")
  assert.equal(response.headers.get("X-Report-Duration-Ms"), "65")

  const payload = reportPerformanceLogPayload({
    studioId: "studio-1",
    days: 30,
    locationId: "loc-1",
    currency: "eur",
    refundMode: "gross",
    partial: true,
    timer,
  })

  assert.equal(payload.scope, "studio-report")
  assert.equal(payload.studioId, "studio-1")
  assert.equal(payload.locationId, "loc-1")
  assert.equal(payload.currency, "eur")
  assert.equal(payload.refundMode, "gross")
  assert.equal(payload.partial, true)
  assert.equal(payload.totalMs, 65)
  assert.deepEqual(payload.steps, [
    { name: "load:data", durationMs: 42 },
    { name: "build report", durationMs: 18 },
  ])

  console.log("Reporting performance logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

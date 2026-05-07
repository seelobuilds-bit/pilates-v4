import assert from "node:assert/strict"
import { buildScheduleClientAlertCounts } from "../../src/lib/schedule-alerts"

function run() {
  const counts = buildScheduleClientAlertCounts([
    { client: { healthIssues: "Knee injury", classNotes: null } },
    { client: { healthIssues: "  ", classNotes: "Prefers front reformer" } },
    { client: { healthIssues: "Pregnant", classNotes: "Avoid jumpboard" } },
    { client: { healthIssues: null, classNotes: "" } },
  ])

  assert.deepEqual(counts, {
    healthAlertCount: 2,
    noteAlertCount: 2,
    clientAlertCount: 3,
  })

  console.log("Schedule alert logic passed")
}

run()

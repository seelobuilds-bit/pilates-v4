import assert from "node:assert/strict"
import { setTimeout as wait } from "node:timers/promises"
import { createStudioReportInvalidationScheduler } from "../../src/lib/reporting/studio-report-invalidation-scheduler"

async function main() {
  const runs: string[] = []
  const coalesced = createStudioReportInvalidationScheduler(async (studioId) => {
    runs.push(studioId)
  }, 5)

  for (let index = 0; index < 10; index += 1) {
    coalesced.schedule("studio_one")
  }
  await wait(20)
  assert.deepEqual(runs, ["studio_one"])

  let releaseFirstRun: () => void = () => {
    throw new Error("The first invalidation run did not start")
  }
  const firstRun = new Promise<void>((resolve) => {
    releaseFirstRun = resolve
  })
  let overlappingRuns = 0
  let maximumOverlappingRuns = 0
  let totalRuns = 0
  const serialized = createStudioReportInvalidationScheduler(async () => {
    totalRuns += 1
    overlappingRuns += 1
    maximumOverlappingRuns = Math.max(maximumOverlappingRuns, overlappingRuns)
    if (totalRuns === 1) await firstRun
    overlappingRuns -= 1
  }, 5)

  serialized.schedule("studio_two")
  await wait(10)
  for (let index = 0; index < 5; index += 1) {
    serialized.schedule("studio_two")
  }
  releaseFirstRun()
  await wait(25)

  assert.equal(totalRuns, 2)
  assert.equal(maximumOverlappingRuns, 1)

  let recoveredRuns = 0
  const originalConsoleError = console.error
  console.error = () => undefined
  try {
    const recoversAfterFailure = createStudioReportInvalidationScheduler(async () => {
      recoveredRuns += 1
      if (recoveredRuns === 1) throw new Error("expected test failure")
    }, 5)
    recoversAfterFailure.schedule("studio_three")
    await wait(10)
    recoversAfterFailure.schedule("studio_three")
    await wait(10)
  } finally {
    console.error = originalConsoleError
  }
  assert.equal(recoveredRuns, 2)

  console.log("studio report invalidation scheduler logic passed")
}

void main()

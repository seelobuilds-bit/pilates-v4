import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { isTransientWriteConflict, withWriteConflictRetry } from "../../src/lib/db-write-conflict-retry"

async function main() {
  // --- which errors count as a retryable write conflict -----------------------

  // The exact shape seen in production on 4 Nov 2026.
  const liveDeadlock = Object.assign(
    new Error(
      'Invalid `prisma.automationJob.createMany()` invocation:\n\nError occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "40P01", message: "deadlock detected", severity: "ERROR" }) })'
    ),
    { name: "PrismaClientUnknownRequestError" }
  )
  assert.equal(isTransientWriteConflict(liveDeadlock), true)
  assert.equal(isTransientWriteConflict({ code: "P2034", message: "Transaction failed due to a write conflict or a deadlock" }), true)
  assert.equal(isTransientWriteConflict(new Error("could not serialize access due to concurrent update")), true)
  assert.equal(isTransientWriteConflict({ code: "P2002", message: "Unique constraint failed" }), false)
  assert.equal(isTransientWriteConflict(new Error("Connection refused")), false)
  assert.equal(isTransientWriteConflict(null), false)
  assert.equal(isTransientWriteConflict("40P01"), false)

  // --- retry behaviour ---------------------------------------------------------

  const noSleep = async () => {}

  let calls = 0
  const retries: number[] = []
  const result = await withWriteConflictRetry(
    async () => {
      calls += 1
      if (calls < 3) throw liveDeadlock
      return "queued"
    },
    { sleep: noSleep, onRetry: (attempt) => retries.push(attempt) }
  )
  assert.equal(result, "queued")
  assert.equal(calls, 3)
  assert.deepEqual(retries, [1, 2])

  // Other errors are thrown at once, without a retry.
  calls = 0
  await assert.rejects(
    withWriteConflictRetry(
      async () => {
        calls += 1
        throw new Error("Connection refused")
      },
      { sleep: noSleep }
    ),
    /Connection refused/
  )
  assert.equal(calls, 1)

  // Gives up after the attempt limit and rethrows the conflict.
  calls = 0
  await assert.rejects(
    withWriteConflictRetry(
      async () => {
        calls += 1
        throw liveDeadlock
      },
      { sleep: noSleep, attempts: 3 }
    ),
    /deadlock detected/
  )
  assert.equal(calls, 3)

  // Backoff grows with the attempt number.
  const delays: number[] = []
  calls = 0
  await withWriteConflictRetry(
    async () => {
      calls += 1
      if (calls < 3) throw liveDeadlock
      return true
    },
    { sleep: async (ms) => void delays.push(ms), random: () => 0.5, baseDelayMs: 100 }
  )
  assert.deepEqual(delays, [100, 200])

  // --- the automation job writers use it, in a fixed key order ------------------

  const source = readFileSync(join(__dirname, "../../src/lib/automation-jobs.ts"), "utf8")
  const createManyCalls = source.match(/db\.automationJob\.createMany\(/g) || []
  const guardedCalls = source.match(/withWriteConflictRetry\(\(\) => db\.automationJob\.createMany\(/g) || []
  assert.ok(createManyCalls.length >= 2)
  assert.equal(guardedCalls.length, createManyCalls.length, "every automation job insert retries write conflicts")
  assert.match(source, /const seeds = \[\.\.\.inputSeeds\]\.sort\(/)
  assert.match(source, /const sortedCreates = \[\.\.\.plan\.create\]\.sort\(/)
  assert.match(source, /withWriteConflictRetry\(\(\) => scheduleAutomationJobsForBookingsCreatedNow\(bookingIds\)/)
  assert.match(source, /skipDuplicates: true/)

  console.log("automation write-conflict retry checks passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

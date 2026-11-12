import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createReportRefreshQueue, isPartialReportPayload } from "../../src/lib/reporting/studio-report-refresh"

// Rebuilding stale reports without stranding database connections (the 12 Nov 2026 jam):
// one rebuild per report, one at a time, and the route keeps the function alive until done.

function deferred() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const tick = () => new Promise((resolve) => setImmediate(resolve))

async function main() {
  // --- Parallel requests for the same report share one rebuild ---------------------------------
  {
    const queue = createReportRefreshQueue()
    const gate = deferred()
    let runs = 0
    const run = () => {
      runs += 1
      return gate.promise
    }
    const first = queue.schedule("studio:days=30", run)
    const second = queue.schedule("studio:days=30", run)
    assert.equal(first, second, "the second request joins the rebuild already queued")
    await tick()
    assert.equal(runs, 1, "six requests for one report start one rebuild, not six")
    assert.equal(queue.pending(), 1)
    gate.resolve()
    await first
    assert.equal(queue.pending(), 0, "a finished rebuild is forgotten")
    void queue.schedule("studio:days=30", run)
    await tick()
    assert.equal(runs, 2, "a later stale visit can rebuild again")
  }

  // --- Different reports rebuild one at a time, never side by side ------------------------------
  {
    const queue = createReportRefreshQueue()
    const gates = [deferred(), deferred(), deferred()]
    const started: number[] = []
    let running = 0
    let mostAtOnce = 0
    const jobs = gates.map((gate, index) =>
      queue.schedule(`studio:report-${index}`, async () => {
        started.push(index)
        running += 1
        mostAtOnce = Math.max(mostAtOnce, running)
        await gate.promise
        running -= 1
      })
    )
    await tick()
    assert.deepEqual(started, [0], "only the first rebuild has started")
    assert.equal(queue.pending(), 3)
    gates[0].resolve()
    await jobs[0]
    await tick()
    assert.deepEqual(started, [0, 1], "the second starts when the first has finished")
    gates[1].resolve()
    gates[2].resolve()
    await Promise.all(jobs)
    assert.deepEqual(started, [0, 1, 2])
    assert.equal(mostAtOnce, 1, "never two rebuilds at once")
    assert.equal(queue.pending(), 0)
  }

  // --- A failed rebuild is logged, never thrown, and does not block the next one ----------------
  {
    const errors: unknown[] = []
    const queue = createReportRefreshQueue((error) => errors.push(error))
    const failing = queue.schedule("studio:a", async () => {
      throw new Error("database unavailable")
    })
    let ranNext = false
    const next = queue.schedule("studio:b", async () => {
      ranNext = true
    })
    await assert.doesNotReject(failing, "after() must never see a rejection")
    await next
    assert.equal(errors.length, 1)
    assert.match(String(errors[0]), /database unavailable/)
    assert.equal(ranNext, true, "the queue carries on after a failure")
    assert.equal(queue.pending(), 0)
  }

  // --- The fallback report is never saved --------------------------------------------------------
  {
    assert.equal(isPartialReportPayload({ partial: true, revenue: { total: 0 } }), true)
    assert.equal(isPartialReportPayload({ partial: false }), false)
    assert.equal(isPartialReportPayload({ revenue: { total: 10 } }), false)
    assert.equal(isPartialReportPayload(null), false)
    assert.equal(isPartialReportPayload("partial"), false)
    assert.match(readFileSync("src/lib/reporting/fallback.ts", "utf8"), /partial: true,/, "the fallback report still marks itself partial")
  }

  // --- Wiring: the route never leaves database work running behind a finished request -----------
  {
    const route = readFileSync("src/app/api/studio/reports/route.ts", "utf8")
    assert.doesNotMatch(route, /\bvoid\s+\w/, "nothing in the Reports route is started and left unawaited")
    assert.match(route, /import \{ after, NextRequest, NextResponse \} from "next\/server"/)
    assert.match(
      route,
      /after\(\s*reportRefreshQueue\.schedule\(cacheKey, \(\) =>\s*buildAndCacheReportPayload\(/,
      "the stale rebuild goes through the queue and after() keeps the function alive for it"
    )
    assert.equal((route.match(/buildAndCacheReportPayload\(/g) ?? []).length, 3, "one definition, the awaited build and the queued rebuild")
    assert.match(
      route,
      /if \(!isPartialReportPayload\(payload\)\) \{\s*await writeStudioReportSnapshot\(/,
      "the snapshot is saved before the request ends, and never from a fallback report"
    )
    assert.match(route, /const payload = await promise\s*\n\s*return NextResponse\.json\(payload, \{ headers: \{ "x-report-cache": "MISS" \} \}\)/, "a report with no saved copy is still built inside its own request")
  }

  console.log("Studio report refresh logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

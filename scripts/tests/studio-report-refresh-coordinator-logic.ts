import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { createStudioReportRefreshCoordinator } from "../../src/lib/reporting/studio-report-refresh-coordinator"
import { isPartialReportPayload } from "../../src/lib/reporting/studio-report-partial-payload"

function deferred() {
  let release: () => void = () => {
    throw new Error("deferred was released before it was created")
  }
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

async function settled(promise: Promise<unknown>) {
  let done = false
  void promise.then(() => {
    done = true
  })
  await wait(5)
  return done
}

async function main() {
  // The 12 Nov 2026 case: a Reports page fires six requests for the same stale
  // report. They must share one rebuild, and every request must hand that
  // rebuild to the platform so the function is not paused part-way through.
  {
    const held: Promise<void>[] = []
    const coordinator = createStudioReportRefreshCoordinator((work) => {
      held.push(work)
    })
    const gate = deferred()
    let rebuilds = 0
    const rebuild = async () => {
      rebuilds += 1
      await gate.promise
    }

    const requests = Array.from({ length: 6 }, () => coordinator.refresh("studio_one:days=30", rebuild))
    await Promise.all(requests)
    await wait(5)

    assert.equal(rebuilds, 1, "six parallel requests share one rebuild")
    assert.equal(held.length, 6, "every request hands the rebuild to the platform")
    assert.equal(new Set(held).size, 1, "and it is the same rebuild each time")
    assert.equal(coordinator.pendingCount(), 1)
    assert.equal(await settled(held[0]), false, "the held work is still running")

    gate.release()
    await held[0]
    assert.equal(coordinator.pendingCount(), 0, "a finished rebuild is forgotten")

    await coordinator.refresh("studio_one:days=30", rebuild)
    await held[held.length - 1]
    assert.equal(rebuilds, 2, "a later stale request starts a new rebuild")
  }

  // When the platform cannot hold the work, the request waits for the rebuild
  // instead of leaving it running on its own.
  {
    const coordinator = createStudioReportRefreshCoordinator(() => {
      throw new Error("waitUntil is not available")
    })
    const gate = deferred()
    let finished = false
    const request = coordinator.refresh("studio_two:days=7", async () => {
      await gate.promise
      finished = true
    })

    assert.equal(await settled(request), false, "the request does not answer before the rebuild is done")
    gate.release()
    await request
    assert.equal(finished, true)
    assert.equal(coordinator.pendingCount(), 0)
  }

  // A failed rebuild is reported, never thrown at the request, and does not
  // block the next attempt.
  {
    const errors: unknown[] = []
    const held: Promise<void>[] = []
    const coordinator = createStudioReportRefreshCoordinator(
      (work) => {
        held.push(work)
      },
      (error) => {
        errors.push(error)
      }
    )
    const failure = new Error("report build failed")
    await coordinator.refresh("studio_three:days=30", async () => {
      throw failure
    })
    await held[0]
    assert.deepEqual(errors, [failure])
    assert.equal(coordinator.pendingCount(), 0)

    let retried = false
    await coordinator.refresh("studio_three:days=30", async () => {
      retried = true
    })
    await held[1]
    assert.equal(retried, true)
  }

  // Different reports rebuild one after another, never side by side, and a
  // failure (even a failing error reporter) does not stop the ones behind it.
  {
    const held: Promise<void>[] = []
    const coordinator = createStudioReportRefreshCoordinator(
      (work) => {
        held.push(work)
      },
      () => {
        throw new Error("the error reporter itself failed")
      }
    )
    const firstGate = deferred()
    const events: string[] = []
    let running = 0
    let mostRunningAtOnce = 0
    const report = (name: string, gate?: Promise<void>, fail = false) => async () => {
      running += 1
      mostRunningAtOnce = Math.max(mostRunningAtOnce, running)
      events.push(`start ${name}`)
      if (gate) await gate
      await wait(2)
      events.push(`end ${name}`)
      running -= 1
      if (fail) throw new Error(`${name} failed`)
    }

    await Promise.all([
      coordinator.refresh("studio_four:days=7", report("7", firstGate.promise, true)),
      coordinator.refresh("studio_four:days=30", report("30")),
      coordinator.refresh("studio_four:days=90", report("90")),
      coordinator.refresh("studio_four:days=30", report("30 again")),
    ])
    await wait(10)
    assert.deepEqual(events, ["start 7"], "the second report waits for the first")
    assert.equal(coordinator.pendingCount(), 3, "three reports queued, the repeat joined its twin")

    firstGate.release()
    await Promise.all(held)
    assert.deepEqual(events, ["start 7", "end 7", "start 30", "end 30", "start 90", "end 90"])
    assert.equal(mostRunningAtOnce, 1)
    assert.equal(coordinator.pendingCount(), 0)
  }

  // The fallback report is never kept as a snapshot.
  assert.equal(isPartialReportPayload({ partial: true, revenue: null }), true)
  assert.equal(isPartialReportPayload({ partial: false }), false)
  assert.equal(isPartialReportPayload({ revenue: { total: 10 } }), false)
  assert.equal(isPartialReportPayload(null), false)
  assert.equal(isPartialReportPayload("partial"), false)

  // The wiring: the Reports route and the snapshot writer must keep using the
  // rules above. A bare `void` on either call is the bug coming back.
  const root = join(__dirname, "..", "..")
  const route = readFileSync(join(root, "src/app/api/studio/reports/route.ts"), "utf8")
  assert.equal(/void\s+buildAndCacheReportPayload\(/.test(route), false, "the route never leaves a rebuild running on its own")
  assert.equal(/void\s+writeStudioReportSnapshot\(/.test(route), false, "the route never leaves a snapshot write running on its own")
  assert.match(route, /await refreshStaleReportSnapshot\(/)
  assert.match(route, /createStudioReportRefreshCoordinator\(\(work\) => after\(work\)\)/)
  const snapshots = readFileSync(join(root, "src/lib/reporting/studio-report-snapshots.ts"), "utf8")
  assert.match(snapshots, /if \(isPartialReportPayload\(payload\)\) return/)

  console.log("studio report refresh coordinator logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

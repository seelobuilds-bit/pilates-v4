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

function holder() {
  const held: Promise<void>[] = []
  return {
    held,
    keepAlive: (work: Promise<void>) => {
      held.push(work)
    },
  }
}

async function main() {
  // The 12 Nov 2026 case: a Reports page fires six requests for the same stale
  // report. They must share one rebuild, and every request must hand that
  // rebuild to the platform so the function is not paused part-way through.
  {
    const { held, keepAlive } = holder()
    const coordinator = createStudioReportRefreshCoordinator(keepAlive)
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

  // A failed rebuild is reported, never thrown at the request, and the report
  // is left alone for the cool-down before it is tried again.
  {
    const errors: unknown[] = []
    const { held, keepAlive } = holder()
    const coordinator = createStudioReportRefreshCoordinator(keepAlive, {
      onError: (error) => {
        errors.push(error)
      },
      cooldownMs: 40,
    })
    const failure = new Error("report build failed")
    await coordinator.refresh("studio_three:days=30", async () => {
      throw failure
    })
    await held[0]
    assert.deepEqual(errors, [failure])
    assert.equal(coordinator.pendingCount(), 0)

    let retried = 0
    const retry = async () => {
      retried += 1
    }
    await coordinator.refresh("studio_three:days=30", retry)
    await wait(5)
    assert.equal(retried, 0, "no second attempt during the cool-down")
    assert.equal(held.length, 1, "and nothing new is handed to the platform")

    let otherReport = 0
    await coordinator.refresh("studio_three:days=7", async () => {
      otherReport += 1
    })
    await held[1]
    assert.equal(otherReport, 1, "a different report is not held back")

    await wait(50)
    await coordinator.refresh("studio_three:days=30", retry)
    await held[2]
    assert.equal(retried, 1, "after the cool-down the report is rebuilt again")
  }

  // A stopgap result also starts the cool-down, so a struggling database is
  // not asked for a full rebuild on every stale visit.
  {
    const { held, keepAlive } = holder()
    const coordinator = createStudioReportRefreshCoordinator(keepAlive, {
      isUnusableResult: isPartialReportPayload,
      cooldownMs: 1_000,
    })
    let rebuilds = 0
    const rebuild = async () => {
      rebuilds += 1
      return { partial: true }
    }
    await coordinator.refresh("studio_five:days=30", rebuild)
    await held[0]
    await coordinator.refresh("studio_five:days=30", rebuild)
    await wait(5)
    assert.equal(rebuilds, 1)
  }

  // Different reports rebuild one after another, never side by side, and a
  // failure (even a failing error reporter) does not stop the ones behind it.
  {
    const { held, keepAlive } = holder()
    const coordinator = createStudioReportRefreshCoordinator(keepAlive, {
      onError: () => {
        throw new Error("the error reporter itself failed")
      },
    })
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

  // A rebuild that never finishes gives up its place after the time limit, is
  // reported, and the next report still gets its turn.
  {
    const errors: unknown[] = []
    const { held, keepAlive } = holder()
    const coordinator = createStudioReportRefreshCoordinator(keepAlive, {
      onError: (error) => {
        errors.push(error)
      },
      runTimeoutMs: 20,
    })
    let secondRan = false
    await coordinator.refresh("studio_six:days=30", () => new Promise(() => {}))
    await coordinator.refresh("studio_six:days=7", async () => {
      secondRan = true
    })
    await Promise.all(held)
    assert.equal(errors.length, 1)
    assert.match(String(errors[0]), /did not finish within 20ms/)
    assert.equal(secondRan, true)
    assert.equal(coordinator.pendingCount(), 0)
  }

  // A rebuild that waited too long for its turn is dropped, not started late.
  {
    const { held, keepAlive } = holder()
    const coordinator = createStudioReportRefreshCoordinator(keepAlive, { maxQueueWaitMs: 15 })
    const gate = deferred()
    let lateRan = false
    await coordinator.refresh("studio_seven:days=30", async () => {
      await gate.promise
    })
    await coordinator.refresh("studio_seven:days=7", async () => {
      lateRan = true
    })
    await wait(30)
    gate.release()
    await Promise.all(held)
    assert.equal(lateRan, false)
    assert.equal(coordinator.pendingCount(), 0)

    let nextVisitRan = false
    await coordinator.refresh("studio_seven:days=7", async () => {
      nextVisitRan = true
    })
    await held[held.length - 1]
    assert.equal(nextVisitRan, true, "the next stale visit tries again")
  }

  // The fallback report is never kept as a snapshot.
  assert.equal(isPartialReportPayload({ partial: true, revenue: null }), true)
  assert.equal(isPartialReportPayload({ partial: false }), false)
  assert.equal(isPartialReportPayload({ revenue: { total: 10 } }), false)
  assert.equal(isPartialReportPayload(null), false)
  assert.equal(isPartialReportPayload("partial"), false)

  // The query runner: after a failure no new query starts, and the failure is
  // only reported once the queries already running have finished.
  {
    process.env.DB_QUERY_CONCURRENCY = "2"
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { runDbQueries, settleAll } = require("../../src/lib/db-query-mode") as typeof import("../../src/lib/db-query-mode")

    const started: number[] = []
    let slowFinished = false
    const failure = new Error("query failed")
    const outcome = await runDbQueries<[number, number, number, number]>([
      async () => {
        started.push(0)
        await wait(20)
        slowFinished = true
        return 0
      },
      async () => {
        started.push(1)
        throw failure
      },
      async () => {
        started.push(2)
        return 2
      },
      async () => {
        started.push(3)
        return 3
      },
    ]).then(
      () => "resolved",
      (error) => (error === failure && slowFinished ? "failed after the running query finished" : "failed early")
    )
    assert.equal(outcome, "failed after the running query finished")
    assert.deepEqual(started, [0, 1], "no query starts after the failure")

    assert.deepEqual(await runDbQueries<[string, number]>([async () => "a", async () => 2]), ["a", 2])

    let siblingFinished = false
    const settleOutcome = await settleAll([
      Promise.reject(failure),
      wait(15).then(() => {
        siblingFinished = true
      }),
    ]).then(
      () => "resolved",
      (error) => (error === failure && siblingFinished ? "failed after its sibling finished" : "failed early")
    )
    assert.equal(settleOutcome, "failed after its sibling finished")
    assert.deepEqual(await settleAll([Promise.resolve(1), Promise.resolve("two")]), [1, "two"])
  }

  // The wiring: the Reports route and the snapshot writer must keep using the
  // rules above. A bare `void` on either call is the bug coming back.
  const root = join(__dirname, "..", "..")
  const route = readFileSync(join(root, "src/app/api/studio/reports/route.ts"), "utf8")
  assert.equal(/void\s+buildAndCacheReportPayload\(/.test(route), false, "the route never leaves a rebuild running on its own")
  assert.equal(/void\s+writeStudioReportSnapshot\(/.test(route), false, "the route never leaves a snapshot write running on its own")
  assert.match(route, /await refreshStaleReportSnapshot\(/)
  assert.match(route, /createStudioReportRefreshCoordinator\(\(work\) => after\(work\)/)
  assert.match(route, /export const maxDuration = \d+/)
  const snapshots = readFileSync(join(root, "src/lib/reporting/studio-report-snapshots.ts"), "utf8")
  assert.match(snapshots, /if \(isPartialReportPayload\(payload\)\) return/)

  console.log("studio report refresh coordinator logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

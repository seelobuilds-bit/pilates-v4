/**
 * Runs "serve the saved report now, rebuild it for next time" safely on serverless.
 *
 * A rebuild that is started and then forgotten (`void rebuild()`) keeps running
 * after the response has gone. The platform may pause the function at that
 * point, part-way through a query, and a paused query keeps its pooled database
 * connection checked out. A Reports page fires several report requests at once,
 * so one visit could hold every pooled connection until the paused function was
 * discarded (12 Nov 2026: about six minutes of timeouts across the site).
 *
 * The rules below prevent that. They hold per function instance: requests that
 * land on different instances each run their own queue.
 *  1. One rebuild per report key at a time. Parallel requests for the same
 *     report join the rebuild that is already queued or running.
 *  2. Rebuilds for different reports run one after another, not side by side,
 *     so a page that asks for six reports uses one report's worth of database
 *     connections at a time.
 *  3. The request does not let go of the rebuild. `keepAlive` hands the work to
 *     the platform (`after()` from `next/server`), which keeps the function
 *     running until the work settles. If the platform cannot take it,
 *     `keepAlive` throws and the caller waits for the rebuild itself.
 *  4. A struggling database is left alone. A rebuild that fails, runs out of
 *     time or only manages a stopgap result is not tried again for that report
 *     until a cool-down has passed, and a rebuild that has queued too long is
 *     dropped instead of starting late and being cut off by the function's
 *     time limit.
 *
 * A rebuild must not call `refresh()` itself: it would wait behind its own
 * place in the queue.
 */
export type KeepAlive = (work: Promise<void>) => void

export type StudioReportRefreshOptions = {
  /** Called with the error when a rebuild fails or runs out of time. */
  onError?: (error: unknown) => void
  /** True when a finished rebuild produced a stopgap that should not be retried at once. */
  isUnusableResult?: (result: unknown) => boolean
  /** Longest one rebuild may hold the queue. */
  runTimeoutMs?: number
  /** A rebuild that waited longer than this for its turn is dropped. */
  maxQueueWaitMs?: number
  /** How long a report is left alone after a failed, timed-out or stopgap rebuild. */
  cooldownMs?: number
}

const DEFAULT_RUN_TIMEOUT_MS = 45_000
const DEFAULT_MAX_QUEUE_WAIT_MS = 30_000
const DEFAULT_COOLDOWN_MS = 120_000
const MAX_COOLDOWN_ENTRIES = 500

export function createStudioReportRefreshCoordinator(
  keepAlive: KeepAlive,
  options: StudioReportRefreshOptions = {}
) {
  const {
    onError = (error: unknown) => {
      console.error("Failed to refresh studio report snapshot:", error)
    },
    isUnusableResult = () => false,
    runTimeoutMs = DEFAULT_RUN_TIMEOUT_MS,
    maxQueueWaitMs = DEFAULT_MAX_QUEUE_WAIT_MS,
    cooldownMs = DEFAULT_COOLDOWN_MS,
  } = options

  const pending = new Map<string, Promise<void>>()
  const coolingDownUntil = new Map<string, number>()
  // The end of the queue. It never rejects, so one failed rebuild cannot stop
  // the ones behind it.
  let tail: Promise<void> = Promise.resolve()

  function report(error: unknown) {
    try {
      onError(error)
    } catch {
      // Reporting a failure must not break the queue.
    }
  }

  function startCooldown(key: string) {
    const now = Date.now()
    for (const [entry, until] of coolingDownUntil) {
      if (until <= now) coolingDownUntil.delete(entry)
    }
    if (coolingDownUntil.size >= MAX_COOLDOWN_ENTRIES) {
      const oldest = coolingDownUntil.keys().next().value
      if (oldest !== undefined) coolingDownUntil.delete(oldest)
    }
    coolingDownUntil.set(key, now + cooldownMs)
  }

  function isCoolingDown(key: string) {
    const until = coolingDownUntil.get(key)
    if (until === undefined) return false
    if (until > Date.now()) return true
    coolingDownUntil.delete(key)
    return false
  }

  async function run(key: string, queuedAt: number, rebuild: () => Promise<unknown>) {
    if (Date.now() - queuedAt > maxQueueWaitMs) return

    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = Symbol("timed out")
    try {
      const outcome = await Promise.race([
        Promise.resolve().then(rebuild),
        new Promise<typeof timedOut>((resolve) => {
          timer = setTimeout(() => resolve(timedOut), runTimeoutMs)
        }),
      ])
      if (outcome === timedOut) {
        startCooldown(key)
        report(new Error(`Studio report rebuild did not finish within ${runTimeoutMs}ms: ${key}`))
      } else if (isUnusableResult(outcome)) {
        startCooldown(key)
      }
    } catch (error) {
      startCooldown(key)
      report(error)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  return {
    /**
     * Queues the rebuild for `key`, or joins the one already queued or running.
     * Resolves when the caller may respond: at once when the platform is
     * holding the work (or the report is cooling down), otherwise when the
     * rebuild has finished. Never rejects.
     */
    refresh(key: string, rebuild: () => Promise<unknown>): Promise<void> {
      let work = pending.get(key)
      if (!work) {
        if (isCoolingDown(key)) return Promise.resolve()

        const queuedAt = Date.now()
        const queued: Promise<void> = tail
          .then(() => run(key, queuedAt, rebuild))
          .catch(() => undefined)
          .finally(() => {
            if (pending.get(key) === queued) pending.delete(key)
          })
        work = queued
        tail = queued
        pending.set(key, queued)
      }

      try {
        keepAlive(work)
        return Promise.resolve()
      } catch {
        return work
      }
    },

    pendingCount() {
      return pending.size
    },
  }
}

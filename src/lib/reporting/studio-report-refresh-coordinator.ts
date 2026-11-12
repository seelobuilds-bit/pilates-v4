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
 * Three rules prevent that:
 *  1. One rebuild per report key at a time. Parallel requests for the same
 *     report join the rebuild that is already queued or running.
 *  2. Rebuilds for different reports run one after another, not side by side,
 *     so a page that asks for six reports uses one report's worth of database
 *     connections at a time.
 *  3. The request does not let go of the rebuild. `keepAlive` hands the work to
 *     the platform (`after()` from `next/server`), which keeps the function
 *     running until the work settles. If the platform cannot take it,
 *     `keepAlive` throws and the caller waits for the rebuild itself.
 */
export type KeepAlive = (work: Promise<void>) => void

export function createStudioReportRefreshCoordinator(
  keepAlive: KeepAlive,
  onError: (error: unknown) => void = (error) => {
    console.error("Failed to refresh studio report snapshot:", error)
  }
) {
  const pending = new Map<string, Promise<void>>()
  // The end of the queue. It never rejects, so one failed rebuild cannot stop
  // the ones behind it.
  let tail: Promise<void> = Promise.resolve()

  return {
    /**
     * Queues the rebuild for `key`, or joins the one already queued or running.
     * Resolves when the caller may respond: at once when the platform is
     * holding the work, otherwise when the rebuild has finished. Never rejects.
     */
    refresh(key: string, rebuild: () => Promise<unknown>): Promise<void> {
      let work = pending.get(key)
      if (!work) {
        const queued: Promise<void> = tail
          .then(rebuild)
          .then(
            () => undefined,
            (error) => {
              try {
                onError(error)
              } catch {
                // Reporting a failure must not break the queue.
              }
            }
          )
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

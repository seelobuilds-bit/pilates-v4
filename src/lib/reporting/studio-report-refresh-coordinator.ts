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
 * Two rules prevent that:
 *  1. One rebuild per report key at a time. Parallel requests join the rebuild
 *     that is already running.
 *  2. The request does not let go of the rebuild. `keepAlive` hands the work to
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
  const inFlight = new Map<string, Promise<void>>()

  return {
    /**
     * Starts the rebuild for `key`, or joins the one already running. Resolves
     * when the caller may respond: at once when the platform is holding the
     * work, otherwise when the rebuild has finished. Never rejects.
     */
    refresh(key: string, rebuild: () => Promise<unknown>): Promise<void> {
      let work = inFlight.get(key)
      if (!work) {
        const started: Promise<void> = Promise.resolve()
          .then(rebuild)
          .then(
            () => undefined,
            (error) => {
              onError(error)
            }
          )
          .finally(() => {
            if (inFlight.get(key) === started) inFlight.delete(key)
          })
        work = started
        inFlight.set(key, work)
      }

      try {
        keepAlive(work)
        return Promise.resolve()
      } catch {
        return work
      }
    },

    inFlightCount() {
      return inFlight.size
    },
  }
}

// Rebuilding a studio report after its saved copy has gone stale (no React, no database here).
//
// Why this exists (12 Nov 2026): the Reports route used to answer with the stale copy and start
// the rebuild without waiting for it. On serverless hosting the function is paused as soon as
// the response is sent, mid-query, and a paused function keeps hold of its pooled database
// connections. One visit to Reports (six report requests at once) held every connection and
// every other page queued for about six minutes. Two rules stop that:
//
//  1. The caller keeps the function alive until the rebuild has settled (`after()` or `await`).
//  2. Rebuilds run one at a time, and parallel requests for the same report share one rebuild,
//     so Reports can never take more than one report's worth of connections in the background.

export type ReportRefreshQueue = {
  /**
   * Queue a rebuild for `key`, or join the one already queued or running for it. The promise
   * never rejects: a failed rebuild is logged and the old copy simply stays until next time.
   */
  schedule(key: string, run: () => Promise<unknown>): Promise<void>
  /** Rebuilds queued or running. */
  pending(): number
}

export function createReportRefreshQueue(
  onError: (error: unknown) => void = (error) => console.error("Failed to refresh studio report snapshot:", error)
): ReportRefreshQueue {
  const inFlight = new Map<string, Promise<void>>()
  let tail: Promise<void> = Promise.resolve()

  return {
    schedule(key, run) {
      const existing = inFlight.get(key)
      if (existing) return existing
      const job = tail
        .then(run)
        .then(
          () => undefined,
          (error) => onError(error)
        )
        .finally(() => {
          inFlight.delete(key)
        })
      tail = job
      inFlight.set(key, job)
      return job
    },
    pending() {
      return inFlight.size
    },
  }
}

/**
 * The fallback report (`partial: true`) is what the builder returns when the real report could
 * not be worked out. It is shown once, never saved: saving it would serve near-empty figures
 * as "fresh" for the next 15 minutes.
 */
export function isPartialReportPayload(payload: unknown) {
  return Boolean(payload && typeof payload === "object" && (payload as { partial?: unknown }).partial === true)
}

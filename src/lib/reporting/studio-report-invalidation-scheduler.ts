export const STUDIO_REPORT_INVALIDATION_DELAY_MS = 250

/**
 * Coalesces best-effort report invalidations and starts them after the current
 * database mutation burst has had time to commit. This is important when the
 * application is using a one-connection pool: starting a second Prisma query
 * from inside a transaction's query extension can otherwise wait on the very
 * transaction that scheduled it.
 */
export function createStudioReportInvalidationScheduler(
  run: (studioId: string) => Promise<void>,
  delayMs = STUDIO_REPORT_INVALIDATION_DELAY_MS
) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const inFlight = new Set<string>()
  const queuedAfterRun = new Set<string>()

  const arm = (studioId: string) => {
    const timer = setTimeout(() => {
      timers.delete(studioId)
      inFlight.add(studioId)
      void run(studioId)
        .catch((error) => {
          console.error("Studio report invalidation failed unexpectedly:", error)
        })
        .finally(() => {
          inFlight.delete(studioId)
          if (queuedAfterRun.delete(studioId)) arm(studioId)
        })
    }, delayMs)
    timers.set(studioId, timer)
  }

  return Object.freeze({
    schedule(studioId: string) {
      if (!studioId) return
      if (inFlight.has(studioId)) {
        queuedAfterRun.add(studioId)
        return
      }
      const existing = timers.get(studioId)
      if (existing) clearTimeout(existing)
      arm(studioId)
    },
  })
}

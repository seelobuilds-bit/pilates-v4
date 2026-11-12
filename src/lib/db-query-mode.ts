import { resolveDbQueryRuntimeConfig } from "./db-runtime-config"

const { isLowPoolMode: LOW_POOL_MODE, concurrency: QUERY_CONCURRENCY } =
  resolveDbQueryRuntimeConfig()

export function isLowPoolMode() {
  return LOW_POOL_MODE
}

export async function runDbQueries<T extends unknown[]>(
  queries: { [K in keyof T]: () => Promise<T[K]> }
): Promise<T> {
  if (!LOW_POOL_MODE && QUERY_CONCURRENCY === Number.POSITIVE_INFINITY) {
    return settleAll(queries.map((query) => query())) as Promise<T>
  }

  const results = new Array(queries.length)
  let nextIndex = 0
  let failed = false
  let firstError: unknown
  const workerCount = Math.max(1, Math.min(QUERY_CONCURRENCY, queries.length))

  // After a failure no new query starts, and the caller only hears about it
  // once the queries already running have finished. Otherwise the caller moves
  // on (and a serverless function can be paused) while queries are still in
  // flight, each holding a pooled connection.
  async function worker() {
    while (!failed && nextIndex < queries.length) {
      const index = nextIndex
      nextIndex += 1
      try {
        results[index] = await queries[index]()
      } catch (error) {
        if (!failed) {
          failed = true
          firstError = error
        }
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  if (failed) throw firstError
  return results as T
}

/**
 * `Promise.all` that waits for every promise to finish before it fails, so a
 * failure never leaves the others running with nobody waiting for them.
 */
export async function settleAll<T extends readonly unknown[] | []>(
  values: T
): Promise<{ -readonly [P in keyof T]: Awaited<T[P]> }> {
  const results = await Promise.allSettled(values)
  for (const result of results) {
    if (result.status === "rejected") throw result.reason
  }
  return results.map((result) => (result as PromiseFulfilledResult<unknown>).value) as {
    -readonly [P in keyof T]: Awaited<T[P]>
  }
}

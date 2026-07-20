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
    return Promise.all(queries.map((query) => query())) as Promise<T>
  }

  const results = new Array(queries.length)
  let nextIndex = 0
  const workerCount = Math.max(1, Math.min(QUERY_CONCURRENCY, queries.length))

  async function worker() {
    while (nextIndex < queries.length) {
      const index = nextIndex
      nextIndex += 1
      results[index] = await queries[index]()
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  return results as T
}

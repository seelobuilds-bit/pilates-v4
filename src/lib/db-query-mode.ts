function resolveConnectionLimit() {
  const raw = process.env.DATABASE_URL
  if (!raw) return null

  try {
    const parsed = new URL(raw)
    const limit = Number(parsed.searchParams.get("connection_limit"))
    return Number.isFinite(limit) && limit > 0 ? limit : null
  } catch {
    return null
  }
}

function shouldForceSerialQueries() {
  const override = process.env.DB_QUERY_MODE?.trim().toLowerCase()
  if (override === "serial") return true
  if (override === "parallel") return false

  const limit = resolveConnectionLimit()
  return Boolean(limit && limit <= 1)
}

function resolveQueryConcurrency() {
  const override = Number(process.env.DB_QUERY_CONCURRENCY)
  if (Number.isFinite(override) && override > 0) {
    return Math.max(1, Math.floor(override))
  }

  const mode = process.env.DB_QUERY_MODE?.trim().toLowerCase()
  if (mode === "parallel") return Number.POSITIVE_INFINITY

  const limit = resolveConnectionLimit()
  if (!limit) return 4
  if (limit <= 1) return 1
  if (limit <= 5) return 2
  if (limit <= 10) return 4
  return Math.min(8, Math.max(4, Math.floor(limit / 2)))
}

const LOW_POOL_MODE = shouldForceSerialQueries()
const QUERY_CONCURRENCY = resolveQueryConcurrency()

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

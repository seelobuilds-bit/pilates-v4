function shouldForceSerialQueries() {
  const override = process.env.DB_QUERY_MODE?.trim().toLowerCase()
  if (override === "serial") return true
  if (override === "parallel") return false

  const raw = process.env.DATABASE_URL
  if (!raw) return false

  try {
    const parsed = new URL(raw)
    const limit = Number(parsed.searchParams.get("connection_limit"))
    return Number.isFinite(limit) && limit > 0 && limit <= 1
  } catch {
    return false
  }
}

const LOW_POOL_MODE = shouldForceSerialQueries()

export function isLowPoolMode() {
  return LOW_POOL_MODE
}

export async function runDbQueries<T extends unknown[]>(
  queries: { [K in keyof T]: () => Promise<T[K]> }
): Promise<T> {
  if (!LOW_POOL_MODE) {
    return Promise.all(queries.map((query) => query())) as Promise<T>
  }

  const results: unknown[] = []
  for (const query of queries) {
    results.push(await query())
  }

  return results as T
}

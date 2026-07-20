const DEFAULT_TRANSACTION_MAX_WAIT_MS = 10_000
const DEFAULT_TRANSACTION_TIMEOUT_MS = 30_000
type RuntimeEnvironment = Record<string, string | undefined>

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

function databaseProfile(raw: string | undefined) {
  if (!raw) return { connectionLimit: null, usesTransactionPooler: false }

  try {
    const parsed = new URL(raw)
    const rawLimit = Number(parsed.searchParams.get("connection_limit"))
    const connectionLimit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : null
    const usesTransactionPooler =
      parsed.searchParams.get("pgbouncer") === "true" || parsed.port === "6543"

    return { connectionLimit, usesTransactionPooler }
  } catch {
    return { connectionLimit: null, usesTransactionPooler: false }
  }
}

export function resolvePrismaTransactionOptions(
  env: RuntimeEnvironment = process.env
) {
  return {
    maxWait: positiveInteger(
      env.PRISMA_TRANSACTION_MAX_WAIT_MS,
      DEFAULT_TRANSACTION_MAX_WAIT_MS
    ),
    timeout: positiveInteger(
      env.PRISMA_TRANSACTION_TIMEOUT_MS,
      DEFAULT_TRANSACTION_TIMEOUT_MS
    ),
  }
}

export function resolveDbQueryRuntimeConfig(
  env: RuntimeEnvironment = process.env
) {
  const mode = env.DB_QUERY_MODE?.trim().toLowerCase()
  const explicitConcurrency = Number(env.DB_QUERY_CONCURRENCY)
  const { connectionLimit, usesTransactionPooler } = databaseProfile(env.DATABASE_URL)

  if (Number.isFinite(explicitConcurrency) && explicitConcurrency > 0) {
    const concurrency = Math.max(1, Math.floor(explicitConcurrency))
    return { concurrency, isLowPoolMode: concurrency === 1 }
  }

  if (mode === "serial" || (connectionLimit !== null && connectionLimit <= 1)) {
    return { concurrency: 1, isLowPoolMode: true }
  }

  // A serverless function's connection_limit is local to that function. Using
  // all of it for one report allows a handful of concurrent functions to
  // exhaust the shared Supabase pool, so pooled runtime traffic stays bounded
  // unless DB_QUERY_CONCURRENCY is deliberately raised.
  if (usesTransactionPooler) {
    const concurrency = connectionLimit === null ? 2 : Math.min(2, connectionLimit)
    return { concurrency, isLowPoolMode: false }
  }

  if (mode === "parallel") {
    return { concurrency: Number.POSITIVE_INFINITY, isLowPoolMode: false }
  }

  if (connectionLimit === null) {
    return { concurrency: 4, isLowPoolMode: false }
  }
  if (connectionLimit <= 5) {
    return { concurrency: 2, isLowPoolMode: false }
  }
  if (connectionLimit <= 10) {
    return { concurrency: 4, isLowPoolMode: false }
  }
  return {
    concurrency: Math.min(8, Math.max(4, Math.floor(connectionLimit / 2))),
    isLowPoolMode: false,
  }
}

export const PRISMA_TRANSACTION_OPTIONS = resolvePrismaTransactionOptions()

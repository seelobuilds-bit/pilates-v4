import { Prisma } from "@prisma/client"
import { db } from "../db"

export const RECURRING_BILLING_RUN_LOCK_KEY =
  "current:recurring-billing-provider-calls:v1"

const DEFAULT_MAX_WAIT_MS = 2_000
// This must exceed the hosting function's normal execution ceiling. If the
// function is terminated first, PostgreSQL closes the transaction and releases
// the lock; the lease must not expire locally while provider calls still run.
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000

type RuntimeEnvironment = Record<string, string | undefined>

export type RecurringBillingRunLeaseResult<T> =
  | { acquired: true; value: T }
  | {
      acquired: false
      reason: "ALREADY_RUNNING" | "INSUFFICIENT_CONNECTION_CAPACITY"
    }

function explicitConnectionLimit(raw: string | undefined) {
  if (!raw) return null

  try {
    const parsed = new URL(raw)
    const value = Number(parsed.searchParams.get("connection_limit"))
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : null
  } catch {
    return null
  }
}

/**
 * The lease deliberately holds one PostgreSQL transaction open while the
 * workers use the normal Prisma pool. A pool explicitly limited to one
 * connection would deadlock, so billing fails closed until it has at least
 * two connections available.
 */
export function recurringBillingRunLeaseReadiness(
  env: RuntimeEnvironment = process.env
) {
  const connectionLimit = explicitConnectionLimit(env.DATABASE_URL)
  return {
    connectionLimit,
    ready: connectionLimit === null || connectionLimit >= 2,
  }
}

/**
 * Runs all recurring payment lanes behind one PostgreSQL advisory lock. The
 * transaction-scoped lock is global across application instances and is
 * released automatically if the worker exits or loses its connection.
 *
 * Worker queries intentionally use the normal Prisma client instead of the
 * lock transaction. This keeps provider calls out of entitlement write
 * transactions while the dedicated transaction does nothing except retain
 * the single-flight lock.
 */
export async function withRecurringBillingRunLease<T>(
  run: () => Promise<T>,
  options: { env?: RuntimeEnvironment; maxWaitMs?: number; timeoutMs?: number } = {}
): Promise<RecurringBillingRunLeaseResult<T>> {
  const readiness = recurringBillingRunLeaseReadiness(options.env)
  if (!readiness.ready) {
    return {
      acquired: false,
      reason: "INSUFFICIENT_CONNECTION_CAPACITY",
    }
  }

  return db.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<Array<{ acquired: boolean }>>(
        Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${RECURRING_BILLING_RUN_LOCK_KEY}, 0)) AS "acquired"`
      )
      if (rows[0]?.acquired !== true) {
        return { acquired: false, reason: "ALREADY_RUNNING" } as const
      }

      return { acquired: true, value: await run() } as const
    },
    {
      maxWait: options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS,
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    }
  )
}

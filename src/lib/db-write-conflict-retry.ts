/**
 * Postgres can abort one of two overlapping writes with a deadlock (40P01) or a
 * serialization failure (40001). Prisma surfaces these either as P2034 or as an
 * "unknown request" error whose message carries the Postgres code. Both are safe
 * to retry when the write itself is idempotent (for example createMany with
 * skipDuplicates on a unique key).
 */
const WRITE_CONFLICT_MESSAGE =
  /\b40P01\b|\b40001\b|deadlock detected|could not serialize access/i

export function isTransientWriteConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const code = "code" in error ? String((error as { code?: unknown }).code ?? "") : ""
  if (code === "P2034" || code === "40P01" || code === "40001") return true
  const message =
    "message" in error ? String((error as { message?: unknown }).message ?? "") : ""
  return WRITE_CONFLICT_MESSAGE.test(message)
}

export type WriteConflictRetryOptions = {
  attempts?: number
  baseDelayMs?: number
  sleep?: (ms: number) => Promise<void>
  random?: () => number
  onRetry?: (attempt: number, error: unknown) => void
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Runs an idempotent write, retrying only on deadlock/serialization conflicts.
 * Any other error is thrown straight away.
 */
export async function withWriteConflictRetry<T>(
  work: () => Promise<T>,
  options: WriteConflictRetryOptions = {}
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 4)
  const baseDelayMs = options.baseDelayMs ?? 75
  const sleep = options.sleep ?? defaultSleep
  const random = options.random ?? Math.random

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work()
    } catch (error) {
      if (attempt >= attempts || !isTransientWriteConflict(error)) throw error
      options.onRetry?.(attempt, error)
      // Jittered backoff so the two competing writers don't collide again.
      await sleep(Math.round(baseDelayMs * attempt * (0.5 + random())))
    }
  }
}

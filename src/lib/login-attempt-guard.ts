import { Prisma } from "@prisma/client"
import { db } from "./db"
import {
  LOGIN_ATTEMPT_WINDOW_MS,
  isOverLoginLimit,
  type LoginAttemptCount,
  type LoginAttemptKey,
} from "./login-attempt-limits"

// Database side of the login limit (rules in login-attempt-limits.ts). If the table isn't there yet
// (prisma/sql/add_login_attempt_limits.sql) or the database errors, logins carry on unlimited:
// the limit must never lock everyone out.

let warnedUnavailable = false

function warnUnavailable(error: unknown) {
  if (warnedUnavailable) return
  warnedUnavailable = true
  const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "unknown"
  console.warn(`[login-limit] limit unavailable (${code}); logins are not being limited`)
}

/**
 * Counts this attempt on every key and says whether it's over a limit. Call it before checking the
 * password. Each key is one atomic statement, so parallel attempts each get their own count.
 */
export async function registerLoginAttempt(keys: LoginAttemptKey[], now = new Date()) {
  if (keys.length === 0) return false
  // Prisma keeps DateTime columns as UTC wall-clock times, so the times are converted to UTC in SQL
  // too; that keeps the window right whatever time zone the database session uses.
  const nowUtc = Prisma.sql`(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')`
  const resetAtUtc = Prisma.sql`(${new Date(now.getTime() + LOGIN_ATTEMPT_WINDOW_MS).toISOString()}::timestamptz AT TIME ZONE 'UTC')`
  try {
    const counts: LoginAttemptCount[] = []
    for (const { key } of keys) {
      const rows = await db.$queryRaw<LoginAttemptCount[]>`
        INSERT INTO "LoginAttemptBucket" ("key", "attempts", "resetAt", "updatedAt")
        VALUES (${key}, 1, ${resetAtUtc}, ${nowUtc})
        ON CONFLICT ("key") DO UPDATE SET
          "attempts" = CASE WHEN "LoginAttemptBucket"."resetAt" <= ${nowUtc} THEN 1 ELSE "LoginAttemptBucket"."attempts" + 1 END,
          "resetAt" = CASE WHEN "LoginAttemptBucket"."resetAt" <= ${nowUtc} THEN ${resetAtUtc} ELSE "LoginAttemptBucket"."resetAt" END,
          "updatedAt" = ${nowUtc}
        RETURNING "key", "attempts"
      `
      counts.push(...rows)
    }
    // Now and then, clear out windows that ended more than a day ago.
    if (Math.random() < 0.02) {
      await db.loginAttemptBucket.deleteMany({
        where: { resetAt: { lt: new Date(now.getTime() - 24 * 60 * 60_000) } },
      })
    }
    return isOverLoginLimit(counts, keys)
  } catch (error) {
    warnUnavailable(error)
    return false
  }
}

/**
 * A correct password: that email's counts are cleared, and the address count gives back this
 * attempt so a studio Wi-Fi full of successful logins never builds up.
 */
export async function recordLoginSuccess(keys: LoginAttemptKey[]) {
  const emailKeys = keys.filter(({ key }) => !key.startsWith("login:ip:")).map(({ key }) => key)
  const ipKeys = keys.filter(({ key }) => key.startsWith("login:ip:")).map(({ key }) => key)
  try {
    if (emailKeys.length) await db.loginAttemptBucket.deleteMany({ where: { key: { in: emailKeys } } })
    for (const key of ipKeys) {
      await db.$executeRaw`
        UPDATE "LoginAttemptBucket" SET "attempts" = GREATEST("attempts" - 1, 0) WHERE "key" = ${key}
      `
    }
  } catch (error) {
    warnUnavailable(error)
  }
}

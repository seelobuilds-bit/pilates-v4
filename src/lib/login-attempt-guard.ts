import { Prisma } from "@prisma/client"
import { db } from "./db"
import {
  LOGIN_ATTEMPT_WINDOW_MS,
  isLoginBlocked,
  loginAccountKey,
  type LoginAttemptBucketRow,
  type LoginAttemptKey,
} from "./login-attempt-limits"

// Database side of the login limit (logic in login-attempt-limits.ts). If the table isn't there yet
// (prisma/sql/add_login_attempt_limits.sql) or the database errors, logins carry on unlimited:
// the limit must never lock everyone out.

let warnedUnavailable = false

function warnUnavailable(error: unknown) {
  if (warnedUnavailable) return
  warnedUnavailable = true
  const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "unknown"
  console.warn(`[login-limit] limit unavailable (${code}); logins are not being limited`)
}

export async function isLoginAttemptBlocked(keys: LoginAttemptKey[], now = new Date()) {
  if (keys.length === 0) return false
  try {
    const rows = await db.loginAttemptBucket.findMany({
      where: { key: { in: keys.map((entry) => entry.key) }, resetAt: { gt: now } },
      select: { key: true, failures: true, resetAt: true },
    })
    return isLoginBlocked(rows as LoginAttemptBucketRow[], keys, now)
  } catch (error) {
    warnUnavailable(error)
    return false
  }
}

export async function recordLoginFailure(keys: LoginAttemptKey[], now = new Date()) {
  if (keys.length === 0) return
  const resetAt = new Date(now.getTime() + LOGIN_ATTEMPT_WINDOW_MS)
  try {
    for (const { key } of keys) {
      // One statement per key, so two servers counting at once can't lose a count.
      await db.$executeRaw`
        INSERT INTO "LoginAttemptBucket" ("key", "failures", "resetAt", "updatedAt")
        VALUES (${key}, 1, ${resetAt}, ${now})
        ON CONFLICT ("key") DO UPDATE SET
          "failures" = CASE WHEN "LoginAttemptBucket"."resetAt" <= ${now} THEN 1 ELSE "LoginAttemptBucket"."failures" + 1 END,
          "resetAt" = CASE WHEN "LoginAttemptBucket"."resetAt" <= ${now} THEN ${resetAt} ELSE "LoginAttemptBucket"."resetAt" END,
          "updatedAt" = ${now}
      `
    }
    // Now and then, clear out windows that ended more than a day ago.
    if (Math.random() < 0.02) {
      await db.loginAttemptBucket.deleteMany({
        where: { resetAt: { lt: new Date(now.getTime() - 24 * 60 * 60_000) } },
      })
    }
  } catch (error) {
    warnUnavailable(error)
  }
}

/** A correct password clears that email's count (the address count stays until its window ends). */
export async function clearLoginFailures(email: string) {
  try {
    await db.loginAttemptBucket.deleteMany({ where: { key: loginAccountKey(email) } })
  } catch (error) {
    warnUnavailable(error)
  }
}

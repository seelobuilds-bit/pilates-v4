import { createHash } from "node:crypto"

// The shared wrong-password limit for every login (staff website, member booking page, app).
// Counted per email and per internet address in the database, so every server sees the same
// numbers. Only wrong passwords count; a correct password clears that email's count.

export const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60_000
/** Wrong passwords for one email before it waits out the window. */
export const ACCOUNT_FAILURE_LIMIT = 10
/** Wrong passwords from one internet address (any emails) before it waits. A busy studio Wi-Fi stays well under. */
export const IP_FAILURE_LIMIT = 50

export type LoginAttemptKey = { key: string; limit: number }
export type LoginAttemptBucketRow = { key: string; failures: number; resetAt: Date }

export function normalizeLoginEmail(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

export function loginAccountKey(email: string) {
  return `login:acct:${createHash("sha256").update(normalizeLoginEmail(email)).digest("hex")}`
}

export function loginAttemptKeys(args: { email: string; ip: string | null | undefined }): LoginAttemptKey[] {
  const keys: LoginAttemptKey[] = []
  const email = normalizeLoginEmail(args.email)
  if (email) keys.push({ key: loginAccountKey(email), limit: ACCOUNT_FAILURE_LIMIT })
  const ip = (args.ip || "").trim()
  // Requests with no address would all share one count, so they're limited by email only.
  if (ip && ip !== "unknown") keys.push({ key: `login:ip:${ip.slice(0, 64)}`, limit: IP_FAILURE_LIMIT })
  return keys
}

export function isLoginBlocked(rows: LoginAttemptBucketRow[], keys: LoginAttemptKey[], now = new Date()) {
  return keys.some(({ key, limit }) => {
    const row = rows.find((candidate) => candidate.key === key)
    return Boolean(row && row.resetAt > now && row.failures >= limit)
  })
}

/** The first address in x-forwarded-for (Vercel sets it), from a Headers object or NextAuth's plain object. */
export function loginRequestIp(headers: Headers | Record<string, unknown> | null | undefined) {
  if (!headers) return null
  const read = (name: string) => {
    if (typeof (headers as Headers).get === "function") return (headers as Headers).get(name)
    const value = (headers as Record<string, unknown>)[name]
    return Array.isArray(value) ? String(value[0] ?? "") : typeof value === "string" ? value : null
  }
  const forwarded = read("x-forwarded-for") || read("x-real-ip") || ""
  return forwarded.split(",")[0]?.trim() || null
}

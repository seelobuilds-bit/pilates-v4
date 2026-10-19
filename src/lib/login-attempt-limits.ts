import { createHash } from "node:crypto"

// The shared password-guessing limit for every login (staff website, member booking page, app).
// Counted in the database so every server sees the same numbers, and counted *before* the
// password is checked, so a burst of parallel guesses can't slip past. A correct password takes
// its own attempt back off the counts.
//
// The tight limit is per email from one internet address, so someone guessing elsewhere can't
// lock the real person out. Looser limits per email (guessing spread over many addresses) and per
// address (one address trying many emails) sit on top. A busy studio Wi-Fi stays well under them.

export const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60_000
/** Attempts for one email from one address in the window. */
export const PAIR_ATTEMPT_LIMIT = 10
/** Attempts for one email from all addresses in the window. */
export const ACCOUNT_ATTEMPT_LIMIT = 100
/** Attempts from one address, any emails, in the window. */
export const IP_ATTEMPT_LIMIT = 100

export type LoginAttemptKey = { key: string; limit: number }
export type LoginAttemptCount = { key: string; attempts: number }

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

export function normalizeLoginEmail(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

function normalizeIp(value: string | null | undefined) {
  const ip = (value || "").trim().slice(0, 64)
  return ip && ip !== "unknown" ? ip : ""
}

/** Every key is hashed or an address: no email is ever stored. */
export function loginAttemptKeys(args: { email: string; ip: string | null | undefined }): LoginAttemptKey[] {
  const email = normalizeLoginEmail(args.email)
  const ip = normalizeIp(args.ip)
  const keys: LoginAttemptKey[] = []
  if (email) {
    // Requests with no address share one "unknown" pair per email, so they still get the tight limit.
    keys.push({ key: `login:pair:${sha256(`${email}|${ip || "unknown"}`)}`, limit: PAIR_ATTEMPT_LIMIT })
    keys.push({ key: `login:acct:${sha256(email)}`, limit: ACCOUNT_ATTEMPT_LIMIT })
  }
  if (ip) keys.push({ key: `login:ip:${ip}`, limit: IP_ATTEMPT_LIMIT })
  return keys
}

/** Counts include the attempt being made, so more than the limit means stop. */
export function isOverLoginLimit(counts: LoginAttemptCount[], keys: LoginAttemptKey[]) {
  return keys.some(({ key, limit }) => {
    const count = counts.find((candidate) => candidate.key === key)
    return Boolean(count && count.attempts > limit)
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

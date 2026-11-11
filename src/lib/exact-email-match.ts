// Looking a member up by a typed email, ignoring capitals but nothing else.
//
// Prisma sends `{ equals, mode: "insensitive" }` to Postgres as ILIKE, where `%` and `_` are
// wildcards: "j%@gmail.com" matched the first member whose email fits, which defeated the per-email
// sign-in limit and let "forgot password" reach members nobody named (November 2026 audit, TOK-5).
// These helpers keep the insensitive search (stored emails can have capitals) and then keep only a
// row whose whole address matches exactly, lower-cased.

/** The lower-cased address, or null when it can't be a real email (then nothing is looked up). */
export function normalizeTypedEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const email = value.trim().toLowerCase()
  if (!email || email.length > 254 || /[%\\\s]/.test(email) || !/^[^@]+@[^@]+$/.test(email)) return null
  return email
}

/** The Prisma filter for candidates. Always pair it with `pickExactEmailMatch`. */
export function emailCandidatesFilter(email: string) {
  return { equals: email, mode: "insensitive" as const }
}

/** The one row whose stored email is exactly the typed one (ignoring capitals and edge spaces). */
export function pickExactEmailMatch<T extends { email: string }>(rows: T[], email: string): T | null {
  return rows.find((row) => row.email.trim().toLowerCase() === email) ?? null
}

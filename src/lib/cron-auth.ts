import { timingSafeEqual } from "node:crypto"

/**
 * Whether a request's Authorization header carries the cron secret ("Bearer <CRON_SECRET>"). Compared
 * in constant time, so the answer's timing says nothing about how much of a guess was right.
 */
export function isCronSecretAuthorization(header: string | null | undefined, secret: string | null | undefined) {
  if (!secret || !header) return false
  const expected = Buffer.from(`Bearer ${secret}`, "utf8")
  const actual = Buffer.from(header, "utf8")
  if (actual.length !== expected.length) return false
  return timingSafeEqual(actual, expected)
}

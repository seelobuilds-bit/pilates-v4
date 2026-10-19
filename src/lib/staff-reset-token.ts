import { createHash, randomBytes } from "node:crypto"

// Staff (User) reset and setup links. The email carries the raw token; the database keeps only
// "sha256:<hash>", so a copied database row can't be used as a link. Links sent before hashing
// (setup links last 7 days) stored the raw token, so both forms are looked up until they expire.

const HASH_PREFIX = "sha256:"
const TOKEN_PATTERN = /^[a-f0-9]{64}$/

export function hashStaffResetToken(token: string) {
  return `${HASH_PREFIX}${createHash("sha256").update(token).digest("hex")}`
}

export function createStaffResetToken() {
  const token = randomBytes(32).toString("hex")
  return { token, storedToken: hashStaffResetToken(token) }
}

/** Only a 64-character hex string can be a staff reset token; anything else (objects included) is refused. */
export function parseStaffResetToken(value: unknown) {
  if (typeof value !== "string") return null
  const token = value.trim().toLowerCase()
  return TOKEN_PATTERN.test(token) ? token : null
}

/** Stored values that match this link: the hashed form, or the raw form for links sent before hashing. */
export function staffResetTokenLookupValues(token: string) {
  return [hashStaffResetToken(token), token]
}

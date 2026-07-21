import { createHash, randomBytes } from "node:crypto"

export function normalizeGiftEmail(value: unknown) {
  return String(value || "").trim().toLowerCase()
}

export function normalizeGiftName(value: unknown, label: string) {
  const name = String(value || "").trim().replace(/\s+/g, " ")
  if (!name || name.length > 100) throw new Error(`${label} is required`)
  return name
}

export function normalizeGiftMessage(value: unknown, allowed: boolean) {
  if (!allowed) return null
  const message = String(value || "").trim()
  if (message.length > 500) throw new Error("Gift message must be 500 characters or fewer")
  return message || null
}

export function createGiftClaimToken() {
  const token = randomBytes(32).toString("base64url")
  return { token, hash: hashGiftClaimToken(token), lastFour: token.slice(-4) }
}

export function hashGiftClaimToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

export function addGiftDays(start: Date, days: number | null) {
  if (!days) return null
  const result = new Date(start)
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

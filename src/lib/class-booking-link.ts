import { createHmac, timingSafeEqual } from "node:crypto"

// "Copy booking link" on the staff class page. The link opens the booking page on one class and
// carries a signed code, so that class (and only that class) can be booked even when it is further
// ahead than the studio's normal booking window. Changing the class id in the link breaks the code.

const LINK_PURPOSE = "class-booking-link:v1"

function linkSecret() {
  return process.env.CLASS_BOOKING_LINK_SECRET || process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET || ""
}

export function signClassBookingLink(input: { studioId: string; classSessionId: string }, secret = linkSecret()) {
  if (!secret) return null
  return createHmac("sha256", secret)
    .update(`${LINK_PURPOSE}:${input.studioId}:${input.classSessionId}`)
    .digest("base64url")
    .slice(0, 32)
}

export function normalizeClassBookingLinkCode(value: unknown) {
  if (typeof value !== "string") return null
  const code = value.trim()
  return /^[A-Za-z0-9_-]{32}$/.test(code) ? code : null
}

export function verifyClassBookingLink(
  input: { studioId: string; classSessionId: string; code: unknown },
  secret = linkSecret()
) {
  const code = normalizeClassBookingLinkCode(input.code)
  const expected = signClassBookingLink(input, secret)
  if (!code || !expected) return false
  const a = Buffer.from(code)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * The booking window is skipped only when every selected class is the one the link was made for
 * (a single class, possibly several places in it).
 */
export function classBookingLinkOpensWindow(input: {
  studioId: string
  classSessionIds: readonly string[]
  code: unknown
}, secret = linkSecret()) {
  const ids = [...new Set(input.classSessionIds)]
  if (ids.length !== 1) return false
  return verifyClassBookingLink({ studioId: input.studioId, classSessionId: ids[0], code: input.code }, secret)
}

export function buildClassBookingLinkPath(input: { subdomain: string; classSessionId: string; code: string | null }) {
  const params = new URLSearchParams({ classSessionId: input.classSessionId })
  if (input.code) params.set("link", input.code)
  return `/${encodeURIComponent(input.subdomain)}/book?${params.toString()}`
}

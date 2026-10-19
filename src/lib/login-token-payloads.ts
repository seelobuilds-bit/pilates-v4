// Which signed tokens count as a login. Tokens made for one job carry a `purpose` (like the
// marketing opt-out links sent before 19 Oct 2026, which used the same secret) and are never a login.

export type ClientLoginPayload = {
  clientId: string
  studioId: string
  email: string
  iat?: number
  exp?: number
}

function hasText(value: unknown) {
  return typeof value === "string" && value.length > 0
}

/** A member login token (booking pages): a client and studio, and no purpose. */
export function isClientLoginPayload(value: unknown): value is ClientLoginPayload {
  if (!value || typeof value !== "object") return false
  const payload = value as Record<string, unknown>
  if ("purpose" in payload) return false
  return hasText(payload.clientId) && hasText(payload.studioId)
}

/** An app login token: a person, a kind of account and a studio, and no purpose. */
export function isMobileLoginPayload(value: unknown) {
  if (!value || typeof value !== "object") return false
  const payload = value as Record<string, unknown>
  if ("purpose" in payload) return false
  return (
    hasText(payload.sub) &&
    (payload.actorType === "USER" || payload.actorType === "CLIENT") &&
    hasText(payload.studioId)
  )
}

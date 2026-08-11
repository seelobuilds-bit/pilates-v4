const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type ClientContactCurrent = {
  firstName: string
  lastName: string
  email: string
  phone: string | null
  marketingSmsOptIn: boolean
}

export type ClientContactChanges = {
  firstName?: string
  lastName?: string
  email?: string
  phone?: string | null
  marketingSmsOptIn?: boolean
}

export type ClientContactUpdate =
  | {
      ok: true
      changes: ClientContactChanges
      emailChanged: boolean
      nextEmail: string
      nextPhone: string | null
    }
  | { ok: false; error: string }

export function normalizeClientEmail(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

export function isValidClientEmail(value: string) {
  return EMAIL_PATTERN.test(value)
}

/**
 * Owners edit client contact details in place, so every field is optional: a key
 * that is absent from the request body is left untouched. Prisma treats
 * `undefined` as "do not update", which is why omitted fields are dropped from
 * the returned changes rather than resolved to their current value.
 */
export function buildClientContactUpdate(input: {
  body: Record<string, unknown>
  current: ClientContactCurrent
}): ClientContactUpdate {
  const { body, current } = input
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key)
  const changes: ClientContactChanges = {}

  if (has("firstName")) {
    const firstName = typeof body.firstName === "string" ? body.firstName.trim() : ""
    if (!firstName) return { ok: false, error: "First name is required" }
    if (firstName !== current.firstName) changes.firstName = firstName
  }

  if (has("lastName")) {
    const lastName = typeof body.lastName === "string" ? body.lastName.trim() : ""
    if (!lastName) return { ok: false, error: "Last name is required" }
    if (lastName !== current.lastName) changes.lastName = lastName
  }

  let nextEmail = current.email
  let emailChanged = false

  if (has("email")) {
    const email = normalizeClientEmail(body.email)
    if (!email) return { ok: false, error: "Email is required" }
    if (!isValidClientEmail(email)) return { ok: false, error: "Enter a valid email address" }
    nextEmail = email
    // Client login matches email case-insensitively, so a case-only edit is a
    // real change to persist but never a change of identity.
    emailChanged = email.toLowerCase() !== current.email.toLowerCase()
    if (email !== current.email) changes.email = email
  }

  let nextPhone = current.phone

  if (has("phone")) {
    const raw = body.phone
    const phone = typeof raw === "string" ? raw.trim() || null : raw === null ? null : current.phone
    nextPhone = phone
    if (phone !== current.phone) changes.phone = phone
  }

  // SMS marketing consent cannot survive without a number to send to. Only
  // withdraw it here — granting consent stays the caller's explicit choice.
  if (!nextPhone && current.marketingSmsOptIn && changes.marketingSmsOptIn === undefined) {
    changes.marketingSmsOptIn = false
  }

  return { ok: true, changes, emailChanged, nextEmail, nextPhone }
}

export const CLIENT_PERSONAL_NOTE_MAX_LENGTH = 5000

export type ClientPersonalNotes = {
  healthIssues: string | null
  classNotes: string | null
}

// Only the two member-owned signup fields may be changed here. Staff notes
// and the separate staff-authored ClientNote records are never part of this patch.
export function parseClientPersonalNotes(body: unknown): Partial<ClientPersonalNotes> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Enter valid notes.")
  }
  const input = body as Record<string, unknown>
  const patch: Partial<ClientPersonalNotes> = {}
  for (const key of ["healthIssues", "classNotes"] as const) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue
    const value = input[key]
    if (value !== null && typeof value !== "string") {
      throw new Error("Notes must be text.")
    }
    if (typeof value === "string" && value.length > CLIENT_PERSONAL_NOTE_MAX_LENGTH) {
      throw new Error(`Each note must be ${CLIENT_PERSONAL_NOTE_MAX_LENGTH} characters or fewer.`)
    }
    patch[key] = value === null ? null : value.trim() || null
  }
  return patch
}

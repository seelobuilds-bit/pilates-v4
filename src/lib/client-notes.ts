import type { Session } from "next-auth"

export function normalizeClientNoteContent(value: unknown) {
  if (typeof value !== "string") return null
  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

export function buildClientNoteAuthor(session: Session) {
  return {
    userId: session.user.id,
    name: `${session.user.firstName} ${session.user.lastName}`.trim(),
    role: session.user.role,
  }
}

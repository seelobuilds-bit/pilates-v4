// Photos for class types and studio locations on the booking pages: only https links are kept.

const MAX_URL_LENGTH = 2048

export function normalizeBookingPhotoUrl(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null }
  if (typeof value !== "string") return { ok: false }
  const trimmed = value.trim()
  if (trimmed.length > MAX_URL_LENGTH) return { ok: false }
  try {
    const url = new URL(trimmed)
    if (url.protocol !== "https:") return { ok: false }
    return { ok: true, value: url.toString() }
  } catch {
    return { ok: false }
  }
}

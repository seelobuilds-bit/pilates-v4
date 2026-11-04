/** Digits and a leading + only, for tel: and sms: links. Null when nothing callable is left. */
export function phoneLinkTarget(phone: string | null | undefined) {
  const raw = typeof phone === "string" ? phone.trim() : ""
  if (!raw) return null
  const cleaned = raw.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "")
  return cleaned.replace(/\D/g, "").length >= 5 ? cleaned : null
}

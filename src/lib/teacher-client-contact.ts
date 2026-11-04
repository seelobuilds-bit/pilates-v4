// What contact details an instructor sees for a client.
//
// Email (and messaging) still follows the studio's "Instructor inbox" setting. The phone number is
// shown whenever the client has a booking in one of the instructor's own classes, so the instructor
// can ring or text someone who is running late, even when the inbox is off (Charlie, Nov 2026).
// Clients the instructor has never taught keep the old rule.

export type TeacherClientContactScope = {
  teacherInboxEnabled: boolean
  /** True when the client has a booking (any status) in one of this instructor's classes. */
  bookedWithTeacher: boolean
}

export function teacherVisibleClientPhone(phone: string | null | undefined, scope: TeacherClientContactScope) {
  if (!scope.teacherInboxEnabled && !scope.bookedWithTeacher) return null
  const trimmed = typeof phone === "string" ? phone.trim() : ""
  return trimmed || null
}

/** Digits and a leading + only, for tel: and sms: links. Null when nothing callable is left. */
export function phoneLinkTarget(phone: string | null | undefined) {
  const raw = typeof phone === "string" ? phone.trim() : ""
  if (!raw) return null
  const cleaned = raw.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "")
  return cleaned.replace(/\D/g, "").length >= 5 ? cleaned : null
}

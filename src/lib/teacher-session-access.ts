// A teacher session only counts while its teacher record is active and matches the session.
// Without this, a session with no teacher id could match every row whose teacher id is empty.

export function isActiveTeacherSession(
  user: { role?: string | null; teacherId?: string | null; studioId?: string | null },
  activeTeacher: { id: string; studioId: string } | null
) {
  if (user.role !== "TEACHER") return true
  if (!user.teacherId || !activeTeacher) return false
  return activeTeacher.id === user.teacherId && (!user.studioId || activeTeacher.studioId === user.studioId)
}

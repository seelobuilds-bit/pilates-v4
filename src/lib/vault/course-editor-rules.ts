// The pure rules behind src/lib/vault/course-editor-access.ts (no database, so tests can load them).
// Who may change a Vault course, and how section and video ids from a request are tied to it.

export type VaultCourseEditorUser = {
  role?: string | null
  studioId?: string | null
  teacherId?: string | null
}

export type VaultCourseOwnership = {
  studioId: string
  creatorId: string | null
}

/** The owner of the course's studio, or the teacher who created the course. Nobody else. */
export function canEditVaultCourse(
  user: VaultCourseEditorUser | null | undefined,
  course: VaultCourseOwnership | null | undefined
) {
  if (!user?.studioId || !course || user.studioId !== course.studioId) return false
  if (user.role === "OWNER") return true
  return user.role === "TEACHER" && Boolean(user.teacherId) && course.creatorId === user.teacherId
}

/** Request values used as ids must be plain text, never an object a database filter could read as a rule. */
export function isVaultId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 191
}

/** A section of this course, and of no other. */
export function vaultModuleInCourseWhere(moduleId: string, courseId: string) {
  return { id: moduleId, courseId }
}

/** A video of this course, and of no other. */
export function vaultLessonInCourseWhere(lessonId: string, courseId: string) {
  return { id: lessonId, module: { courseId } }
}

/** A clean list of { id, order } pairs for a reorder request, or null when the body is not one. */
export function parseVaultOrderList(value: unknown): Array<{ id: string; order: number }> | null {
  if (!Array.isArray(value) || value.length > 500) return null
  const items: Array<{ id: string; order: number }> = []
  for (const entry of value) {
    const candidate = entry as { id?: unknown; order?: unknown } | null
    if (!candidate || !isVaultId(candidate.id)) return null
    if (typeof candidate.order !== "number" || !Number.isInteger(candidate.order) || candidate.order < 0) return null
    items.push({ id: candidate.id, order: candidate.order })
  }
  return items
}

import type { Prisma } from "@prisma/client"

// The teacher fields an API response may carry. A full Teacher row includes pay rates, and a full
// User row includes the password hash and reset link, so responses always pick fields from here.

export const teacherNameUserSelect = {
  id: true,
  firstName: true,
  lastName: true,
} satisfies Prisma.UserSelect

/** For members and the public: who teaches the class. */
export const publicTeacherSelect = {
  id: true,
  bio: true,
  specialties: true,
  user: { select: { firstName: true, lastName: true } },
} satisfies Prisma.TeacherSelect

/** For the studio owner: adds the teacher's contact email. */
export const studioTeacherContactSelect = {
  id: true,
  bio: true,
  specialties: true,
  isActive: true,
  user: { select: { ...teacherNameUserSelect, email: true } },
} satisfies Prisma.TeacherSelect

/** Drops the password hash and reset link from a client or user row before it goes in a response. */
export function withoutLoginSecrets<T extends { password?: unknown; resetToken?: unknown }>(
  row: T
): Omit<T, "password" | "resetToken"> {
  const { password, resetToken, ...rest } = row
  void password
  void resetToken
  return rest
}

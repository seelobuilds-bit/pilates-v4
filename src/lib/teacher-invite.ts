// Who a studio owner may add as a teacher by typing an email address.
//
// Adding someone must never give the owner a way into an existing login: owner, HQ and other
// non-teacher logins are refused, so are teachers already at a studio. A teacher login with no
// studio (their teacher record was deleted) can be added again; its password is never reset.

export type ExistingInviteUser = {
  role: string
  password: string | null
  teacher: { studioId: string } | null
} | null

export type TeacherInviteDecision =
  | { ok: true; needsSetupLink: boolean }
  | { ok: false; status: 400 | 409; error: string }

export function decideTeacherInviteForExistingUser(
  user: ExistingInviteUser,
  studioId: string
): TeacherInviteDecision {
  if (!user) return { ok: true, needsSetupLink: true }

  if (user.teacher?.studioId === studioId) {
    return { ok: false, status: 400, error: "Teacher already exists at this studio" }
  }

  if (user.teacher) {
    return {
      ok: false,
      status: 409,
      error: "This email is already a teacher at another studio. Ask them for a different email, or contact support@thecurrent.app.",
    }
  }

  if (user.role !== "TEACHER") {
    return {
      ok: false,
      status: 409,
      error: "This email already has a CURRENT login that isn't a teacher login, so it can't be added as a teacher. Use a different email, or contact support@thecurrent.app.",
    }
  }

  return { ok: true, needsSetupLink: !user.password }
}

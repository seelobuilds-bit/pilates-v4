// Who may list Vault enrolments, and which rows they get (GET /api/vault/enrollments).
//
// Two views only:
//   - "mine" (myEnrollments=true): the signed-in person's own enrolments, nothing else.
//   - the studio view (anything else): owners only, and ALWAYS limited to their own studio's
//     courses. Before November 2026 any other value of the parameter ("0", "false", ...) skipped
//     the studio filter and returned every studio's members.

export type VaultEnrollmentListUser = {
  id?: string | null
  role?: string | null
  studioId?: string | null
  teacherId?: string | null
}

export type VaultEnrollmentListScope =
  | { ok: false; status: 401 | 403; error: string }
  | { ok: true; mine: true; where: { OR: Array<{ teacherId: string } | { userId: string }> } }
  | { ok: true; mine: false; studioId: string; where: { course: { studioId: string } } }

export function resolveVaultEnrollmentListScope(args: {
  myEnrollmentsParam: string | null | undefined
  user: VaultEnrollmentListUser | null | undefined
}): VaultEnrollmentListScope {
  const user = args.user
  if (!user?.id) return { ok: false, status: 401, error: "Unauthorized" }

  if (args.myEnrollmentsParam === "true") {
    const or: Array<{ teacherId: string } | { userId: string }> = []
    if (user.teacherId) or.push({ teacherId: user.teacherId })
    or.push({ userId: user.id })
    return { ok: true, mine: true, where: { OR: or } }
  }

  if (!user.studioId) return { ok: false, status: 401, error: "Unauthorized" }
  if (user.role !== "OWNER") return { ok: false, status: 403, error: "Forbidden" }
  return { ok: true, mine: false, studioId: user.studioId, where: { course: { studioId: user.studioId } } }
}

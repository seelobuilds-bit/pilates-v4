// Who may change a Vault course and its sections and videos through the course routes
// (/api/vault/courses/[courseId]/**), and which rows a request may touch.
//
// Two rules, both missing before November 2026:
//   1. Only the studio's owner, or the teacher who created the course, may change it. Before, any
//      teacher of the studio could reprice, unpublish or delete the owner's paid videos.
//   2. A section or video id in a request must belong to the course in the address. Before, the
//      course was checked but the section and video ids were not, so staff of one studio could
//      read, change or delete another studio's videos by naming them.

import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"

import {
  canEditVaultCourse,
  type VaultCourseEditorUser,
} from "@/lib/vault/course-editor-rules"

export {
  canEditVaultCourse,
  isVaultId,
  parseVaultOrderList,
  vaultLessonInCourseWhere,
  vaultModuleInCourseWhere,
} from "@/lib/vault/course-editor-rules"
export type { VaultCourseEditorUser, VaultCourseOwnership } from "@/lib/vault/course-editor-rules"

type EditorAccess =
  | { ok: true; course: { id: string; studioId: string; creatorId: string | null; isPublished: boolean; publishedAt: Date | null } }
  | { ok: false; response: NextResponse }

/**
 * The course in the address, if the signed-in person may change it and the studio's Vault is on.
 * A course of another studio answers "not found", exactly like one that does not exist.
 */
export async function requireVaultCourseEditor(
  courseId: string,
  user: VaultCourseEditorUser | null | undefined
): Promise<EditorAccess> {
  if (!user?.studioId) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const course = await db.vaultCourse.findFirst({
    where: { id: courseId, studioId: user.studioId },
    select: { id: true, studioId: true, creatorId: true, isPublished: true, publishedAt: true },
  })
  if (!course) {
    return { ok: false, response: NextResponse.json({ error: "Course not found" }, { status: 404 }) }
  }

  if (!canEditVaultCourse(user, course)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Only the studio owner or the course's creator can change this course" }, { status: 403 }),
    }
  }

  const disabledResponse = await requireStudioFeatureGate(course.studioId, "vaultEnabled", "Vault")
  if (disabledResponse) return { ok: false, response: disabledResponse }

  return { ok: true, course }
}

export function vaultRowNotFound(what: "Module" | "Lesson") {
  return NextResponse.json({ error: `${what} not found` }, { status: 404 })
}

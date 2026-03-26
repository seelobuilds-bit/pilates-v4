import { db } from "@/lib/db"

export async function isTeacherClassFlowContributionEnabled(studioId: string) {
  const config = await db.studioAppConfig.findUnique({
    where: { studioId },
    select: { teacherClassFlowContributionEnabled: true },
  })

  return config?.teacherClassFlowContributionEnabled === true
}

export async function resolveClassFlowContributionAccess(args: {
  studioId: string
  role?: string | null
  teacherId?: string | null
}) {
  if (!args.studioId || !args.role) {
    return { canContribute: false, teacherContributionsEnabled: false }
  }

  if (args.role === "OWNER") {
    return { canContribute: true, teacherContributionsEnabled: true }
  }

  const teacherContributionsEnabled = await isTeacherClassFlowContributionEnabled(args.studioId)
  const canContribute =
    args.role === "TEACHER" && Boolean(args.teacherId) && teacherContributionsEnabled

  return {
    canContribute,
    teacherContributionsEnabled,
  }
}

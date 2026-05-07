import { db } from "@/lib/db"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

export async function isClassFlowsFeatureEnabled(studioId: string) {
  const modules = await getStudioModuleAccess(studioId)
  return modules.classFlowsEnabled
}

export function clampClassFlowProgress(value: unknown) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return null
  }

  return Math.max(0, Math.min(100, Math.round(value)))
}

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

  const teacherContributionsEnabled = await isTeacherClassFlowContributionEnabled(args.studioId)

  if (args.role === "OWNER") {
    return { canContribute: true, teacherContributionsEnabled }
  }

  const canContribute =
    args.role === "TEACHER" && Boolean(args.teacherId) && teacherContributionsEnabled

  return {
    canContribute,
    teacherContributionsEnabled,
  }
}

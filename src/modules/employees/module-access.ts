import { db } from "@/lib/db"
import { isDemoStudioId } from "@/lib/demo-studio"

export type StudioModuleAccess = {
  invoicesEnabled: boolean
  employeesEnabled: boolean
  timeOffEnabled: boolean
  teacherInboxEnabled: boolean
  teacherReportsEnabled: boolean
}

export async function getStudioModuleAccess(studioId: string): Promise<StudioModuleAccess> {
  const [studio, isDemoStudio] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        invoicesEnabled: true,
        employeesEnabled: true,
        timeOffEnabled: true,
        teacherInboxEnabled: true,
        teacherReportsEnabled: true,
      },
    }),
    isDemoStudioId(studioId),
  ])

  return {
    invoicesEnabled: studio?.invoicesEnabled !== false,
    employeesEnabled: isDemoStudio ? false : studio?.employeesEnabled === true,
    timeOffEnabled: studio?.timeOffEnabled !== false,
    teacherInboxEnabled: studio?.teacherInboxEnabled !== false,
    teacherReportsEnabled: studio?.teacherReportsEnabled !== false,
  }
}

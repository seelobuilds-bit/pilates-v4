import { db } from "@/lib/db"
import { isDemoStudioId } from "@/lib/demo-studio"

export type StudioModuleAccess = {
  invoicesEnabled: boolean
  employeesEnabled: boolean
  timeOffEnabled: boolean
}

export async function getStudioModuleAccess(studioId: string): Promise<StudioModuleAccess> {
  const [studio, isDemoStudio] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        invoicesEnabled: true,
        employeesEnabled: true,
        timeOffEnabled: true,
      },
    }),
    isDemoStudioId(studioId),
  ])

  return {
    invoicesEnabled: studio?.invoicesEnabled !== false,
    employeesEnabled: isDemoStudio ? false : studio?.employeesEnabled === true,
    timeOffEnabled: studio?.timeOffEnabled !== false,
  }
}

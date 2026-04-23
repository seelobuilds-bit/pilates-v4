import { db } from "@/lib/db"
import { isDemoStudioId } from "@/lib/demo-studio"
import { applyGlobalFeatureVisibility } from "@/lib/studio-feature-visibility"
import { getPlatformSettings } from "@/lib/platform-settings"

export type StudioModuleAccess = {
  invoicesEnabled: boolean
  employeesEnabled: boolean
  timeOffEnabled: boolean
  teacherInboxEnabled: boolean
  teacherReportsEnabled: boolean
  classFlowsEnabled: boolean
  marketingEnabled: boolean
  communityEnabled: boolean
  storeEnabled: boolean
  leaderboardsEnabled: boolean
  vaultEnabled: boolean
  socialEnabled: boolean
  formsEnabled: boolean
}

export async function getStudioModuleAccess(studioId: string): Promise<StudioModuleAccess> {
  const [studio, isDemoStudio, platformSettings] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        invoicesEnabled: true,
        employeesEnabled: true,
        timeOffEnabled: true,
        teacherInboxEnabled: true,
        teacherReportsEnabled: true,
        appConfig: {
          select: {
            featureVisibilityConfig: true,
          },
        },
      },
    }),
    isDemoStudioId(studioId),
    getPlatformSettings(),
  ])

  const featureVisibility = applyGlobalFeatureVisibility(
    studio?.appConfig?.featureVisibilityConfig,
    platformSettings.featureVisibilityConfig
  )

  return {
    invoicesEnabled: studio?.invoicesEnabled !== false,
    employeesEnabled: isDemoStudio ? false : studio?.employeesEnabled === true,
    timeOffEnabled: studio?.timeOffEnabled !== false,
    teacherInboxEnabled: studio?.teacherInboxEnabled !== false,
    teacherReportsEnabled: studio?.teacherReportsEnabled !== false,
    classFlowsEnabled: featureVisibility.classFlowsEnabled,
    marketingEnabled: featureVisibility.marketingEnabled,
    communityEnabled: featureVisibility.communityEnabled,
    storeEnabled: featureVisibility.storeEnabled,
    leaderboardsEnabled: featureVisibility.leaderboardsEnabled,
    vaultEnabled: featureVisibility.vaultEnabled,
    socialEnabled: featureVisibility.socialEnabled,
    formsEnabled: featureVisibility.formsEnabled,
  }
}

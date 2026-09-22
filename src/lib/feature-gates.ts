import { NextResponse } from "next/server"
import { getStudioModuleAccess, type StudioModuleAccess } from "@/modules/employees/module-access"

export type StudioFeatureGate = Extract<
  keyof StudioModuleAccess,
  | "classFlowsEnabled"
  | "reportsEnabled"
  | "inboxEnabled"
  | "marketingEnabled"
  | "communityEnabled"
  | "storeEnabled"
  | "leaderboardsEnabled"
  | "vaultEnabled"
  | "socialEnabled"
  | "formsEnabled"
  | "taskTrackerEnabled"
>

export async function requireStudioFeatureGate(
  studioId: string,
  feature: StudioFeatureGate,
  label = "Feature"
) {
  const moduleAccess = await getStudioModuleAccess(studioId)
  if (moduleAccess[feature] !== false) {
    return null
  }

  return NextResponse.json({ error: `${label} is not available` }, { status: 404 })
}

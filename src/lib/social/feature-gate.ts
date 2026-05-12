import { NextResponse } from "next/server"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

export async function requireSocialFeatureGate(studioId: string | null | undefined) {
  if (!studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const moduleAccess = await getStudioModuleAccess(studioId)
  if (moduleAccess.socialEnabled !== false) {
    return null
  }

  return NextResponse.json({ error: "Social Media is not available" }, { status: 404 })
}

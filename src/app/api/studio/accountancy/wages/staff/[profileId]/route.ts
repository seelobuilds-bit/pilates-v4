import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { parseDateOnly, toDateOnly } from "@/lib/accountancy/money"
import { WAGE_PROFILE_SELECT, toWageProfile } from "@/lib/accountancy/wages-costs"
import { isUniqueClash, parseProfileForStudio, readJsonObject, wagesError, wagesJson } from "@/lib/accountancy/wages-api"

export const dynamic = "force-dynamic"

// Change a person's pay details, stop them (last day worked) or start them again.
// { action: "stop", endDate } | { action: "restart" } | the full details.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { profileId } = await params
  const body = await readJsonObject(request)
  if (!body) return wagesError("Nothing was sent.")

  try {
    const existing = await db.staffWageProfile.findFirst({ where: { id: profileId, studioId: owner.studioId }, select: { id: true, startDate: true } })
    if (!existing) return wagesError("That person isn't on your wages list.", 404)

    if (body.action === "stop") {
      const endDate = body.endDate ? parseDateOnly(body.endDate) : parseDateOnly(toDateOnly(new Date()))
      if (!endDate) return wagesError("Pick their last day.")
      if (existing.startDate && endDate < existing.startDate) return wagesError("Their last day is before their start date.")
      const updated = await db.staffWageProfile.update({ where: { id: profileId }, data: { isActive: false, endDate }, select: WAGE_PROFILE_SELECT })
      return wagesJson({ profile: toWageProfile(updated) })
    }
    if (body.action === "restart") {
      const updated = await db.staffWageProfile.update({ where: { id: profileId }, data: { isActive: true, endDate: null }, select: WAGE_PROFILE_SELECT })
      return wagesJson({ profile: toWageProfile(updated) })
    }

    const parsed = await parseProfileForStudio(owner.studioId, body)
    if (!parsed.ok) return wagesError(parsed.error)
    const updated = await db.staffWageProfile.update({ where: { id: profileId }, data: parsed.data, select: WAGE_PROFILE_SELECT })
    return wagesJson({ profile: toWageProfile(updated) })
  } catch (error) {
    if (isUniqueClash(error)) return wagesError("That instructor is already on your wages list.", 409)
    console.error("Failed to update wages person:", error)
    return wagesError("Could not save. Please try again.", 500)
  }
}

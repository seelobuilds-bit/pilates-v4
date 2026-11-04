import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { parseDateOnly } from "@/lib/accountancy/money"
import { localDateIn } from "@/lib/accountancy/wages"
import { WAGE_PROFILE_SELECT, loadStudioTimeZone, toWageProfile } from "@/lib/accountancy/wages-costs"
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
    const existing = await db.staffWageProfile.findFirst({
      where: { id: profileId, studioId: owner.studioId },
      select: { id: true, startDate: true, isActive: true },
    })
    if (!existing) return wagesError("That person isn't on your wages list.", 404)
    const where = { id: existing.id, studioId: owner.studioId }

    if (body.action === "stop") {
      const endDate = body.endDate ? parseDateOnly(body.endDate) : parseDateOnly(localDateIn(new Date(), await loadStudioTimeZone(owner.studioId)))
      if (!endDate) return wagesError("Pick their last day.")
      if (existing.startDate && endDate < existing.startDate) return wagesError("Their last day is before their start date.")
      const updated = await db.staffWageProfile.update({ where, data: { isActive: false, endDate }, select: WAGE_PROFILE_SELECT })
      return wagesJson({ profile: toWageProfile(updated) })
    }
    if (body.action === "restart") {
      const updated = await db.staffWageProfile.update({ where, data: { isActive: true, endDate: null }, select: WAGE_PROFILE_SELECT })
      return wagesJson({ profile: toWageProfile(updated) })
    }

    const parsed = await parseProfileForStudio(owner.studioId, body)
    if (!parsed.ok) return wagesError(parsed.error)
    // A stopped person with their last day cleared is back on the books; otherwise "stopped" stays as it was.
    const isActive = existing.isActive || parsed.data.endDate === null
    const updated = await db.staffWageProfile.update({ where, data: { ...parsed.data, isActive }, select: WAGE_PROFILE_SELECT })
    return wagesJson({ profile: toWageProfile(updated) })
  } catch (error) {
    if (isUniqueClash(error)) return wagesError("That instructor is already on your wages list.", 409)
    console.error("Failed to update wages person:", error)
    return wagesError("Could not save. Please try again.", 500)
  }
}

// Take someone off the wages list altogether (added by mistake). Their hours, holidays and sick
// days go too. Someone who has left should be stopped instead, so past months still add up.
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { profileId } = await params

  try {
    const removed = await db.$transaction([
      db.staffTimeEntry.deleteMany({ where: { profileId, studioId: owner.studioId } }),
      db.staffWageProfile.deleteMany({ where: { id: profileId, studioId: owner.studioId } }),
    ])
    if (removed[1].count === 0) return wagesError("That person is already off your wages list.", 404)
    return wagesJson({ removed: removed[1].count, entriesRemoved: removed[0].count })
  } catch (error) {
    console.error("Failed to remove wages person:", error)
    return wagesError("Could not remove them. Please try again.", 500)
  }
}

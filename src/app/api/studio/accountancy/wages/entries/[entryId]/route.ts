import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { readJsonObject, wagesError, wagesJson } from "@/lib/accountancy/wages-api"
import { parseTimeEntryInput } from "@/lib/accountancy/wages-input"

export const dynamic = "force-dynamic"

// Fix one day's hours, holiday or sick day: { profileId, kind, date, hours, note }.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ entryId: string }> }) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { entryId } = await params
  const body = await readJsonObject(request)
  if (!body) return wagesError("Nothing was sent.")
  const parsed = parseTimeEntryInput(body, { single: true })
  if (!parsed.ok) return wagesError(parsed.error)

  try {
    const [entry, profile] = await Promise.all([
      db.staffTimeEntry.findFirst({ where: { id: entryId, studioId: owner.studioId }, select: { id: true } }),
      db.staffWageProfile.findFirst({ where: { id: parsed.data.profileId, studioId: owner.studioId }, select: { id: true } }),
    ])
    if (!entry) return wagesError("That entry is gone. It may have been removed.", 404)
    if (!profile) return wagesError("That person isn't on your wages list.", 404)
    const updated = await db.staffTimeEntry.updateMany({
      where: { id: entry.id, studioId: owner.studioId },
      data: { profileId: profile.id, kind: parsed.data.kind, date: parsed.data.dates[0], hours: parsed.data.hours, note: parsed.data.note },
    })
    if (updated.count === 0) return wagesError("That entry is gone. It may have been removed.", 404)
    return wagesJson({ updated: updated.count })
  } catch (error) {
    console.error("Failed to update wages time entry:", error)
    return wagesError("Could not save. Please try again.", 500)
  }
}

// Remove hours, a holiday or a sick day added by mistake.
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ entryId: string }> }) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { entryId } = await params

  try {
    const removed = await db.staffTimeEntry.deleteMany({ where: { id: entryId, studioId: owner.studioId } })
    if (removed.count === 0) return wagesError("That entry is already gone.", 404)
    return wagesJson({ removed: removed.count })
  } catch (error) {
    console.error("Failed to remove wages time entry:", error)
    return wagesError("Could not remove it. Please try again.", 500)
  }
}

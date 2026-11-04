import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { readJsonObject, wagesError, wagesJson } from "@/lib/accountancy/wages-api"
import { parseTimeEntryInput } from "@/lib/accountancy/wages-input"

export const dynamic = "force-dynamic"

// Add hours worked, a holiday or a sick day (optionally on several days in a row).
export async function POST(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const body = await readJsonObject(request)
  if (!body) return wagesError("Nothing was sent.")
  const parsed = parseTimeEntryInput(body)
  if (!parsed.ok) return wagesError(parsed.error)

  try {
    const profile = await db.staffWageProfile.findFirst({ where: { id: parsed.data.profileId, studioId: owner.studioId }, select: { id: true } })
    if (!profile) return wagesError("That person isn't on your wages list.", 404)
    const created = await db.staffTimeEntry.createMany({
      data: parsed.data.dates.map((date) => ({
        date,
        kind: parsed.data.kind,
        hours: parsed.data.hours,
        note: parsed.data.note,
        createdById: owner.userId,
        studioId: owner.studioId,
        profileId: profile.id,
      })),
    })
    return wagesJson({ added: created.count }, 201)
  } catch (error) {
    console.error("Failed to add wages time entry:", error)
    return wagesError("Could not save. Please try again.", 500)
  }
}

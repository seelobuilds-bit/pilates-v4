import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { wagesError, wagesJson } from "@/lib/accountancy/wages-api"

export const dynamic = "force-dynamic"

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

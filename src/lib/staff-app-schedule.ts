import { db } from "@/lib/db"

export type StaffSessionCounts = {
  /** Bookings marked as attended (checked in). */
  checkedInCount: number
  /** People still waiting for a place. */
  waitlistCount: number
}

/**
 * Check-ins and waiting lists for a set of classes, for the new team look in the phone apps
 * (switch apps.staffNewLook). Two grouped counts, whatever the number of classes.
 */
export async function loadStaffSessionCounts(studioId: string, sessionIds: string[]): Promise<Map<string, StaffSessionCounts>> {
  const counts = new Map<string, StaffSessionCounts>()
  if (sessionIds.length === 0) return counts
  for (const id of sessionIds) counts.set(id, { checkedInCount: 0, waitlistCount: 0 })

  const [checkedIn, waiting] = await Promise.all([
    db.booking.groupBy({
      by: ["classSessionId"],
      where: { studioId, classSessionId: { in: sessionIds }, status: "COMPLETED" },
      _count: { _all: true },
    }),
    db.waitlist.groupBy({
      by: ["classSessionId"],
      where: { studioId, classSessionId: { in: sessionIds }, status: "WAITING" },
      _count: { _all: true },
    }),
  ])
  for (const row of checkedIn) {
    const entry = counts.get(row.classSessionId)
    if (entry) entry.checkedInCount = row._count._all
  }
  for (const row of waiting) {
    const entry = counts.get(row.classSessionId)
    if (entry) entry.waitlistCount = row._count._all
  }
  return counts
}

/** The class's own photo for the team look: https only, otherwise null. */
export function staffClassPhoto(imageUrl: string | null | undefined): string | null {
  const value = String(imageUrl || "").trim()
  return /^https:\/\//i.test(value) ? value : null
}

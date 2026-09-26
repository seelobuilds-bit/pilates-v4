import { db } from "@/lib/db"
import { isHiddenFromNormalBooking } from "@/lib/class-event-settings"

// Remembered per studio for a short while: every timetable request needs this list, and ticking a
// class type changes it rarely (the change shows within this time).
const HIDDEN_EVENTS_CACHE_MS = 30_000
const hiddenEventsCache = new Map<string, { expiresAt: number; ids: string[] }>()

/**
 * Class types ticked "This is an event" but not "Also show on your booking page". Timetable and
 * app queries leave them out in the query itself, so a day's row limit is spent on normal classes.
 */
export async function loadHiddenEventClassTypeIds(studioId: string) {
  const cached = hiddenEventsCache.get(studioId)
  if (cached && cached.expiresAt > Date.now()) return cached.ids
  const classTypes = await db.classType.findMany({
    where: { studioId },
    select: { id: true, bookingFlowConfig: true },
  })
  const ids = classTypes.filter((classType) => isHiddenFromNormalBooking(classType.bookingFlowConfig)).map((classType) => classType.id)
  hiddenEventsCache.set(studioId, { expiresAt: Date.now() + HIDDEN_EVENTS_CACHE_MS, ids })
  return ids
}

/** Called when a class type is saved, so this server shows the change straight away. */
export function forgetHiddenEventClassTypeIds(studioId: string) {
  hiddenEventsCache.delete(studioId)
}

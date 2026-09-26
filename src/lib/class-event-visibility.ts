import { db } from "@/lib/db"
import { isHiddenFromNormalBooking } from "@/lib/class-event-settings"

/**
 * Class types ticked "This is an event" but not "Also show on your booking page". Timetable and
 * app queries leave them out in the query itself, so a day's row limit is spent on normal classes.
 */
export async function loadHiddenEventClassTypeIds(studioId: string) {
  const classTypes = await db.classType.findMany({
    where: { studioId },
    select: { id: true, bookingFlowConfig: true },
  })
  return classTypes.filter((classType) => isHiddenFromNormalBooking(classType.bookingFlowConfig)).map((classType) => classType.id)
}

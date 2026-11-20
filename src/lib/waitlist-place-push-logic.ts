import { textDateLabel, textTimeLabel } from "./texts/wording"

// The phone notification a member on a waiting list gets when a place opens (November 2026).
// It goes out beside the waiting list email, to members who have the studio's app. No database
// here, so the wording can be tested on its own.

/** The `type` the apps read when the notification is tapped: it opens the member's Bookings. */
export const WAITLIST_PLACE_PUSH_TYPE = "waitlist_place_open"
/** The choice on the member's phone that this obeys ("Bookings" in the apps). */
export const WAITLIST_PLACE_PUSH_CATEGORY = "BOOKINGS" as const
/** The studio's own switch: Settings > Waitlist Notifications, and Features & rules in CURRENT admin. */
export const WAITLIST_PLACE_PUSH_FEATURE = "booking.waitlistAppNotifications" as const

export function buildWaitlistPlacePush(input: {
  className: string
  startTime: Date
  timeZone: string
  classSessionId?: string | null
}) {
  const className = input.className.replace(/\s+/g, " ").trim() || "your class"
  const when = `${textDateLabel(input.startTime, input.timeZone)} at ${textTimeLabel(input.startTime, input.timeZone)}`
  return {
    title: "A spot just opened",
    // Same promise as the email: everyone waiting is told, and the first to book gets it.
    body: `${className}, ${when}. First come, first served: open the app to book.`,
    data: {
      type: WAITLIST_PLACE_PUSH_TYPE,
      ...(input.classSessionId ? { classSessionId: input.classSessionId } : {}),
    },
  }
}

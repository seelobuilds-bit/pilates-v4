// Plain words for whether an automation is sending, and who gets it first when
// it is switched on. Shared by the builder, the edit screen and the list.

import { describeFillQuietClassesRule, normalizeFillQuietClassesSettings } from "./fill-quiet-classes"

export type AutomationStatusValue = "DRAFT" | "ACTIVE" | "PAUSED" | "ARCHIVED"

export function isAutomationOn(status: string | null | undefined) {
  return status === "ACTIVE"
}

export function describeAutomationStatus(status: string | null | undefined) {
  if (status === "ACTIVE") return { on: true, label: "On", detail: "Sending to customers" }
  if (status === "PAUSED") return { on: false, label: "Off", detail: "Paused: nobody receives this email" }
  if (status === "ARCHIVED") return { on: false, label: "Off", detail: "Archived: nobody receives this email" }
  return { on: false, label: "Off", detail: "Draft: nobody receives this email" }
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`
}

/** Who starts receiving an automation the moment it is switched on (as the sync in automation-jobs does it). */
export function describeSwitchOnAudience(input: {
  trigger: string
  triggerDays?: number | null
  reminderHours?: number | null
  creditsThreshold?: number | null
  fillClassSettings?: unknown
  hasSegments?: boolean
}) {
  const days = (fallback: number) => (input.triggerDays && input.triggerDays > 0 ? input.triggerDays : fallback)
  const groupNote = input.hasSegments ? " Only people in the chosen groups are included." : ""
  const consentNote = " Only customers who said yes to marketing messages receive it."
  let who: string
  switch (input.trigger) {
    case "CLIENT_INACTIVE":
      who = `Everyone who has not booked for ${plural(days(30), "day")} gets it straight away, spread over a few hours. After that, people get it as they reach ${plural(days(30), "day")} without booking.`
      break
    case "SIGNUP_NO_BOOKING":
      who = `People who signed up in the last ${plural(days(3), "day")} and have not booked get it when their wait ends, then new sign-ups who do not book.`
      break
    case "SEGMENT_JOINED":
      who = "Nobody is emailed straight away: people already in the group are skipped. People who join the group from now on get it."
      break
    case "WELCOME":
      who = "Nobody is emailed straight away. People who sign up from now on get it."
      break
    case "BOOKING_CONFIRMED":
      who = "Nobody is emailed straight away. People get it after bookings made from now on."
      break
    case "BOOKING_CANCELLED":
      who = "Nobody is emailed straight away. People get it after cancellations from now on."
      break
    case "CLASS_REMINDER":
      who = `Everyone already booked into an upcoming class gets it ${plural(input.reminderHours && input.reminderHours > 0 ? input.reminderHours : 24, "hour")} before their class, and so does everyone who books later.`
      break
    case "CLASS_FOLLOWUP":
      who = "Everyone booked into a class that has not finished yet gets it after their class, and so does everyone who books later."
      break
    case "REVIEW_REQUEST":
      who = "Nobody is emailed about past classes. From now on, customers get it after every chosen number of classes marked as attended."
      break
    case "CREDITS_LOW":
      who = `Nobody is emailed straight away. From now on, customers get it when a booking with a class pack leaves them with ${plural(input.creditsThreshold ?? 1, "credit")} or fewer. Once per pack.`
      break
    case "FILL_QUIET_CLASSES": {
      const settings = normalizeFillQuietClassesSettings(input.fillClassSettings)
      who = `Nobody is emailed about past classes. Every few minutes between 9am and 9pm it looks for classes running low. ${describeFillQuietClassesRule(settings)} Nobody gets it twice for one class, or more than once in ${plural(settings.cooldownDays, "day")}, and it stops once the class is full.`
      break
    }
    case "BIRTHDAY":
      who = "Customers with a birthday saved get it on their birthday."
      break
    case "MEMBERSHIP_EXPIRING":
      who = `Members whose cancelled membership is ending get it ${plural(days(7), "day")} before it ends.`
      break
    default:
      who = "It starts sending to customers who match."
  }
  return `${who}${groupNote}${consentNote}`
}

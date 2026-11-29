// Sample details for an automation "Send a test". Everything a real send takes
// from the customer or their booking gets a realistic stand-in; the studio's own
// name, booking link and locations stay real. Kept free of database imports.

import { formatDateInTimeZone } from "../timezone"
import type { AutomationMessageVars } from "./automation-message"

const DAY_IN_MS = 24 * 60 * 60 * 1000

export const AUTOMATION_TEST_SUBJECT_PREFIX = "[Test] "

/** What a link in a test email points at: a page explaining it came from a test. */
export type AutomationTestLinkKind = "opt-out" | "form" | "review" | "referral"

export function buildAutomationTestLinkUrl(baseUrl: string, kind: AutomationTestLinkKind) {
  return `${baseUrl.replace(/\/$/, "")}/api/marketing/test-link?for=${kind}`
}

function dateLabel(date: Date, timeZone: string) {
  return formatDateInTimeZone(date, timeZone, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
}

function nextWeekday(from: Date, weekday: number) {
  const date = new Date(from.getTime() + DAY_IN_MS)
  // Midday UTC is the same calendar day in every studio time zone we serve.
  date.setUTCHours(12, 0, 0, 0)
  while (date.getUTCDay() !== weekday) date.setTime(date.getTime() + DAY_IN_MS)
  return date
}

export function buildAutomationTestVars(input: {
  studioName: string
  bookingLink: string | null
  baseUrl: string
  timeZone?: string | null
  now?: Date
  recipient?: { firstName?: string | null; lastName?: string | null }
  triggerDays?: number | null
  locationName?: string | null
  teacherName?: string | null
  segmentName?: string | null
  formTitle?: string | null
  hasLinkedForm?: boolean
}): AutomationMessageVars {
  const now = input.now ?? new Date()
  const timeZone = input.timeZone || "Europe/Dublin"
  const classDay = nextWeekday(now, 4)
  const days = (fallback: number) =>
    typeof input.triggerDays === "number" && Number.isFinite(input.triggerDays) && input.triggerDays > 0
      ? Math.round(input.triggerDays)
      : fallback
  const inactiveDays = days(30)
  const daysBeforeExpiry = days(7)
  const lastVisit = dateLabel(new Date(now.getTime() - inactiveDays * DAY_IN_MS), timeZone)
  const classDate = dateLabel(classDay, timeZone)

  const vars: AutomationMessageVars = {
    firstName: input.recipient?.firstName?.trim() || "Ava",
    lastName: input.recipient?.lastName?.trim() || "Murphy",
    studioName: input.studioName,
    bookingLink: input.bookingLink,
    className: "Reformer Flow",
    date: classDate,
    time: "9:30 AM",
    classDate,
    classTime: "9:30 AM",
    locationName: input.locationName?.trim() || "Main Studio",
    teacherName: input.teacherName?.trim() || "Sarah Kelly",
    reviewLink: buildAutomationTestLinkUrl(input.baseUrl, "review"),
    inactiveDays: String(inactiveDays),
    lastBookingDate: lastVisit,
    lastActivityDate: lastVisit,
    birthdayDate: dateLabel(now, timeZone),
    membershipName: "Monthly Unlimited",
    membershipType: "Class subscription",
    expiryDate: dateLabel(new Date(now.getTime() + daysBeforeExpiry * DAY_IN_MS), timeZone),
    expiryTime: "11:59 PM",
    daysBeforeExpiry: String(daysBeforeExpiry),
    daysSinceSignup: String(days(3)),
    segmentName: input.segmentName?.trim() || "your group",
    creditsLeft: "1 credit",
    packName: "5 Class Pack",
    packExpiryDate: dateLabel(new Date(now.getTime() + 21 * DAY_IN_MS), timeZone),
    // Never a real member's link, and none is made for the person testing.
    referralLink: buildAutomationTestLinkUrl(input.baseUrl, "referral"),
    // "Fill quiet classes": a made-up regular's usual Thursday class, which has room.
    classWeekday: "Thursday",
    classDay: "Thursday",
    spotsLeft: "3 spots",
    timesBooked: "5",
    // The studio's own booking page: a test never links to a real member's class booking.
    classBookingLink: input.bookingLink,
  }

  // A real send creates a signing link only when a form is linked; so does the test.
  if (input.hasLinkedForm) {
    vars.formLink = buildAutomationTestLinkUrl(input.baseUrl, "form")
    vars.formTitle = input.formTitle?.trim() || "your form"
  }

  return vars
}

export function withAutomationTestSubject(subject: string | null | undefined) {
  const trimmed = (subject || "").trim()
  return trimmed.startsWith(AUTOMATION_TEST_SUBJECT_PREFIX.trim()) ? trimmed : `${AUTOMATION_TEST_SUBJECT_PREFIX}${trimmed}`
}

// The small "this is what it means" previews on the Booking page settings. Reads settings only:
// nothing here decides what a customer can book or see. The spaces-left wording comes from the
// same helper the real booking page uses, so the preview can't drift from it.

import type { PublicAvailabilityDisplay } from "./booking-flow-config"
import { formatPublicAvailability } from "./public-booking-availability"

export const BOOKING_SETTINGS_VIEWS = ["booking", "customers", "website"] as const
export type BookingSettingsView = (typeof BOOKING_SETTINGS_VIEWS)[number]

export const BOOKING_SETTINGS_VIEW_LABELS: Record<BookingSettingsView, string> = {
  booking: "How people book",
  customers: "What they see",
  website: "Your website",
}

/** The same three, short enough to sit side by side on a phone. */
export const BOOKING_SETTINGS_VIEW_SHORT_LABELS: Record<BookingSettingsView, string> = {
  booking: "Booking",
  customers: "What they see",
  website: "Website",
}

/** An unknown or missing ?view= opens the first tab. */
export function resolveBookingSettingsView(value: string | null | undefined): BookingSettingsView {
  return (BOOKING_SETTINGS_VIEWS as readonly string[]).includes(value || "") ? (value as BookingSettingsView) : "booking"
}

function addDays(date: Date, days: number) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  next.setDate(next.getDate() + days)
  return next
}

function parseDateOnly(value: string | null | undefined) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "")
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(date.getTime()) ? null : date
}

export type BookingWindowPreview = {
  /** The last day anyone can book today. */
  everyoneUntil: Date
  /** The last day a member can book today. Never earlier than everyoneUntil. */
  membersUntil: Date
  /** Members get extra days. */
  membersGetLonger: boolean
  /** Share of the bar (0-100) that everyone can book; the rest is members only. */
  everyoneShare: number
  /** Set when the studio opens on a date that is still to come. */
  opensOn: Date | null
}

export function bookingWindowPreview(input: {
  today: Date
  maxAdvanceBookingDays: number
  memberMaxAdvanceBookingDays: number
  bookingStartDate?: string | null
}): BookingWindowPreview {
  const everyoneDays = Math.max(1, Math.round(input.maxAdvanceBookingDays) || 1)
  const memberDays = Math.max(everyoneDays, Math.round(input.memberMaxAdvanceBookingDays) || everyoneDays)
  const today = addDays(input.today, 0)
  const opens = parseDateOnly(input.bookingStartDate)
  return {
    everyoneUntil: addDays(today, everyoneDays),
    membersUntil: addDays(today, memberDays),
    membersGetLonger: memberDays > everyoneDays,
    everyoneShare: Math.round((everyoneDays / memberDays) * 100),
    opensOn: opens && opens.getTime() > today.getTime() ? opens : null,
  }
}

export type AvailabilityExample = {
  /** What kind of class this example stands for. */
  kind: "plenty" | "nearlyFull" | "full"
  spotsLeft: number
  capacity: number
  /** The words a customer sees on the booking page. */
  label: string
}

/** Three example classes (plenty of room, nearly full, full) worded as customers would see them. */
export function availabilityExamples(display: PublicAvailabilityDisplay, lowAvailabilityThreshold: number): AvailabilityExample[] {
  const capacity = 10
  const threshold = Math.max(1, Math.min(99, Math.round(lowAvailabilityThreshold) || 1))
  // "Nearly full" sits inside the studio's own limit where it can, so the example shows the number.
  const nearlyFull = Math.max(1, Math.min(2, threshold))
  const plenty = Math.max(nearlyFull + 1, Math.min(capacity, Math.max(6, threshold + 1)))
  const examples: Array<Pick<AvailabilityExample, "kind" | "spotsLeft">> = [
    { kind: "plenty", spotsLeft: plenty },
    { kind: "nearlyFull", spotsLeft: nearlyFull },
    { kind: "full", spotsLeft: 0 },
  ]
  return examples.map((example) => ({
    ...example,
    capacity,
    label: formatPublicAvailability({
      spotsLeft: example.spotsLeft,
      capacity,
      display,
      lowAvailabilityThreshold: threshold,
      fullLabel: "Waitlist",
    }),
  }))
}

/** The name a customer sees for a class or a teacher, given the two "hide names" settings. */
export function previewNames(input: {
  hideClassTypeNames: boolean
  hideTeacherNames: boolean
  className?: string | null
  teacherName?: string | null
}) {
  return {
    className: input.hideClassTypeNames ? "Class" : input.className || "Reformer Pilates",
    teacherName: input.hideTeacherNames ? "Instructor" : input.teacherName || "Your teacher",
  }
}

// --- First screen: step by step, timetable, or both --------------------------------------------
// Two saved settings sit behind one plain choice: which way of booking opens first
// (defaultPublicView) and whether members get the two buttons to switch (publicViewToggleEnabled).

export const FIRST_SCREEN_CHOICES = ["guided", "schedule", "both"] as const
export type FirstScreenChoice = (typeof FIRST_SCREEN_CHOICES)[number]
type FirstScreenSettings = { defaultPublicView: "guided" | "schedule"; publicViewToggleEnabled: boolean }

/** What the studio offers today: one way of booking, or both with a switch. */
export function firstScreenChoice(settings: Partial<FirstScreenSettings>): FirstScreenChoice {
  if (settings.publicViewToggleEnabled !== false) return "both"
  return settings.defaultPublicView === "schedule" ? "schedule" : "guided"
}

/**
 * The settings to save for a choice. "Both" keeps whichever way opens first today, and
 * `opensFirst` changes it; picking one way on its own takes the switch off the booking page.
 */
export function applyFirstScreenChoice<T extends FirstScreenSettings>(
  settings: T,
  choice: FirstScreenChoice,
  opensFirst?: "guided" | "schedule"
): T {
  if (choice === "both") {
    const first = opensFirst || (settings.defaultPublicView === "schedule" ? "schedule" : "guided")
    return { ...settings, defaultPublicView: first, publicViewToggleEnabled: true }
  }
  return { ...settings, defaultPublicView: choice, publicViewToggleEnabled: false }
}

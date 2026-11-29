"use client"

import { createContext } from "react"

// The studio Settings page is one screen underneath, with one "save" that every setting shares.
// On the new look ("New menu and home page" switch) it is shown in parts: a short Settings home,
// and sections opened from the page each one controls (Booking rules from Classes, Team settings
// from Teachers, and so on). Showing parts of the same screen, instead of copying settings into
// new screens, is what guarantees every setting still loads and saves exactly as it always has.

export type SettingsSection =
  | "studio-details" // name, web address, currency, country, time zone
  | "brand-app" // logo, colour, booking page look, fonts, the phone app's name and pictures
  | "website-links" // booking page link and the codes for the studio's own website
  | "account" // the owner's name and login email
  | "booking-rules" // cancellation windows and waiting-list notifications
  | "team" // what teachers can see and do, team tools, time-off policy, teacher reviews
  | "schedule" // who's booked on the schedule, class swap approval
  | "client-access" // send a client a "set your password" link

export type SettingsSectionView = {
  sections: readonly SettingsSection[]
  title: string
  description: string
  /** Where the section was opened from, shown as a link above the title. */
  back?: { href: string; label: string }
  /** Pages with closely related settings, shown as buttons under the title. */
  related?: readonly { href: string; label: string }[]
  /** The Settings home also shows the search box and the list of where everything lives. */
  finder?: boolean
}

/** Set by the section pages; the Settings page reads it to know which part to show. */
export const SettingsSectionContext = createContext<SettingsSectionView | null>(null)

export const SETTINGS_HOME_VIEW: SettingsSectionView = {
  sections: ["studio-details", "brand-app", "website-links", "account"],
  title: "Settings",
  description: "Your studio's details, brand, website links and your own login. Everything else sits beside the thing it controls: search below to find it.",
  finder: true,
}

// The Settings home shows one of its four parts at a time, as tabs across the full page, instead
// of one long narrow column. The cards behind every tab stay loaded with the page, so anything
// typed on one tab is still there, and still saved, after looking at another.
export const SETTINGS_HOME_TABS = [
  { value: "studio-details", label: "Your studio" },
  { value: "brand-app", label: "Brand & app" },
  { value: "website-links", label: "Website links" },
  { value: "account", label: "Your login" },
] as const satisfies readonly { value: SettingsSection; label: string }[]

export type SettingsHomeTab = (typeof SETTINGS_HOME_TABS)[number]["value"]

export const DEFAULT_SETTINGS_HOME_TAB: SettingsHomeTab = "studio-details"

/** The tab named in a link ("/studio/settings?tab=brand-app"); anything else opens the first tab. */
export function settingsHomeTabFromQuery(raw: string | null | undefined): SettingsHomeTab {
  return SETTINGS_HOME_TABS.find((tab) => tab.value === raw)?.value ?? DEFAULT_SETTINGS_HOME_TAB
}

export const SETTINGS_SECTION_VIEWS = {
  "booking-rules": {
    sections: ["booking-rules"],
    title: "Booking rules",
    description: "How late a client can cancel, and how people on a waiting list hear about a free spot.",
    back: { href: "/studio/classes", label: "Classes" },
    related: [{ href: "/studio/booking-flow", label: "Booking page: what clients see and how far ahead they book" }],
  },
  team: {
    sections: ["team"],
    title: "Team settings",
    description: "What your teachers can see and do, the team tools you use, time off and teacher reviews.",
    back: { href: "/studio/teachers", label: "Teachers" },
    related: [{ href: "/studio/employees/payroll", label: "Teacher pay" }],
  },
  schedule: {
    sections: ["schedule"],
    title: "Schedule settings",
    description: "How classes look on the schedule, and whether teachers need your OK to swap a class.",
    back: { href: "/studio/schedule", label: "Schedule" },
  },
  "client-access": {
    sections: ["client-access"],
    title: "Client logins",
    description: "Send a client a fresh link to set their password.",
    back: { href: "/studio/clients", label: "Clients" },
    related: [{ href: "/studio/settings/forms", label: "Forms & waivers" }],
  },
} as const satisfies Record<string, SettingsSectionView>

export type SettingsSectionPageKey = keyof typeof SETTINGS_SECTION_VIEWS

// Sections whose changes are kept with the shared "Save changes" button (the others save on their
// own: a switch that saves as you flip it, or a card with its own button).
export const SECTIONS_WITH_SHARED_SAVE: ReadonlySet<SettingsSection> = new Set([
  "studio-details",
  "brand-app",
  "booking-rules",
  "team",
  "schedule",
])

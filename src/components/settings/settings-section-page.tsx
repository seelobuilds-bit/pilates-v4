"use client"

import SettingsPage from "@/app/(dashboard)/studio/settings/page"
import { SETTINGS_SECTION_VIEWS, SettingsSectionContext, type SettingsSectionPageKey } from "./settings-sections"

/**
 * One section of the studio Settings page, shown on its own under the page it controls (for
 * example Booking rules under Classes). It is the Settings page itself with the other sections
 * hidden, so it loads and saves through exactly the same code.
 */
export function SettingsSectionPage({ section }: { section: SettingsSectionPageKey }) {
  return (
    <SettingsSectionContext.Provider value={SETTINGS_SECTION_VIEWS[section]}>
      <SettingsPage />
    </SettingsSectionContext.Provider>
  )
}

import { SettingsSectionPage } from "@/components/settings/settings-section-page"
import { requireNewDashboardLook } from "@/lib/dashboard-look"

// Schedule > Schedule settings: who's booked on the schedule, class swap approval.
// New look only; on today's look these settings are on the main Settings page.
export default async function StudioScheduleSettingsPage() {
  await requireNewDashboardLook("/studio/settings")
  return <SettingsSectionPage section="schedule" />
}

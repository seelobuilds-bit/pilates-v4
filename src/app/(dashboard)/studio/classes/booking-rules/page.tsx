import { SettingsSectionPage } from "@/components/settings/settings-section-page"
import { requireNewDashboardLook } from "@/lib/dashboard-look"

// Classes > Booking rules: cancellation windows and waiting-list notifications.
// New look only; on today's look these settings are on the main Settings page.
export default async function StudioBookingRulesPage() {
  await requireNewDashboardLook("/studio/settings")
  return <SettingsSectionPage section="booking-rules" />
}

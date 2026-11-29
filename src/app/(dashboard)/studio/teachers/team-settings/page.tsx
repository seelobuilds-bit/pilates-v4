import { SettingsSectionPage } from "@/components/settings/settings-section-page"
import { requireNewDashboardLook } from "@/lib/dashboard-look"

// Teachers > Team settings: what teachers can see and do, team tools, time off, reviews.
// New look only; on today's look these settings are on the main Settings page.
export default async function StudioTeamSettingsPage() {
  await requireNewDashboardLook("/studio/settings")
  return <SettingsSectionPage section="team" />
}

import { SettingsSectionPage } from "@/components/settings/settings-section-page"
import { requireNewDashboardLook } from "@/lib/dashboard-look"

// Clients > Client logins: send a client a link to set their password.
// New look only; on today's look these settings are on the main Settings page.
export default async function StudioClientLoginsPage() {
  await requireNewDashboardLook("/studio/settings")
  return <SettingsSectionPage section="client-access" />
}

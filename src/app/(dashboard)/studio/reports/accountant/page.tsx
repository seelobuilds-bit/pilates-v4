import { AccountantExportPage } from "@/components/reports/accountant-export-page"

export default function StudioAccountantExportPage() {
  return <AccountantExportPage apiPath="/api/studio/reports/accountant" backHref="/studio/reports" />
}

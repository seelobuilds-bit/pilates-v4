import { AccountantExportPage } from "@/components/reports/accountant-export-page"

export default function DemoAccountantExportPage() {
  return <AccountantExportPage apiPath="/api/demo/reports/accountant" backHref="/demo/reports" />
}

import type { Metadata } from "next"
import LegalPage from "@/components/legal/legal-page"

export const metadata: Metadata = {
  title: "Support | The Current App",
  description: "Support contact information for The Current App.",
}

export default function SupportPage() {
  return (
    <LegalPage
      title="Support - The Current App"
      subtitle="Contact information for app support, feedback, and account requests."
      items={[
        "For app support, email: support@thecurrent.app",
        "For privacy or account deletion requests, email: support@thecurrent.app",
        "Privacy Policy: https://www.thecurrent.app/privacy-policy",
        "Terms of Service: https://www.thecurrent.app/terms-of-service",
        "Data Deletion: https://www.thecurrent.app/data-deletion",
      ]}
    />
  )
}

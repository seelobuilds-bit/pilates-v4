import type { Metadata } from "next"
import LegalPage from "@/components/legal/legal-page"

export const metadata: Metadata = {
  title: "Privacy Policy | The Current App",
  description: "Privacy Policy for The Current App.",
}

export default function PrivacyPolicyPage() {
  return (
    <LegalPage
      title="Privacy Policy – The Current App"
      subtitle="This policy explains how The Current App handles user information."
      items={[
        "We collect basic user data necessary to provide our services, including account information and connected Instagram account data.",
        "We use this data solely to operate and improve our platform.",
        "We do not sell or share user data with third parties.",
        "Users may request data deletion at any time by contacting: charlie@thecurrent.app",
        "We take reasonable measures to protect user data.",
        "By using our service, you agree to this policy.",
      ]}
    />
  )
}

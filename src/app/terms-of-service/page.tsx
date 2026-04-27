import type { Metadata } from "next"
import LegalPage from "@/components/legal/legal-page"

export const metadata: Metadata = {
  title: "Terms of Service | The Current App",
  description: "Terms of Service for The Current App.",
}

export default function TermsOfServicePage() {
  return (
    <LegalPage
      title="Terms of Service – The Current App"
      subtitle="These terms govern the use of The Current App."
      items={[
        "By using The Current App, you agree to use the platform in compliance with all applicable laws.",
        "We provide software tools for managing bookings, communication, and integrations.",
        "We are not responsible for misuse of the platform or third-party integrations.",
        "We reserve the right to suspend or terminate accounts that violate our terms.",
        "For support, contact: charlie@thecurrent.app",
      ]}
    />
  )
}

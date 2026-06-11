import type { Metadata } from "next"
import LegalPage from "@/components/legal/legal-page"

export const metadata: Metadata = {
  title: "Data Deletion | The Current App",
  description: "Data deletion policy for The Current App.",
}

export default function DataDeletionPage() {
  return (
    <LegalPage
      title="Data Deletion - The Current App"
      subtitle="This page explains how users can request deletion of their data."
      items={[
        "Users can request deletion of their account data at any time by emailing support@thecurrent.app.",
        "Please include the email address used for the account, the studio name or subdomain, and whether the request relates to an owner, teacher, or client account.",
        "We may need to verify the request before changing or deleting account data.",
        "Some information may need to be retained where required for legal, security, payment, tax, dispute, safety, booking, or audit obligations.",
        "When deletion is approved, we will delete or de-identify eligible account data within a reasonable timeframe and confirm when the request has been handled.",
      ]}
    />
  )
}

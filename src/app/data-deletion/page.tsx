import type { Metadata } from "next"
import LegalPage from "@/components/legal/legal-page"

export const metadata: Metadata = {
  title: "Data Deletion | The Current App",
  description: "Data deletion policy for The Current App.",
}

export default function DataDeletionPage() {
  return (
    <LegalPage
      title="Data Deletion – The Current App"
      subtitle="This page explains how users can request deletion of their data."
      items={[
        "Users can request deletion of their data at any time.",
        "To request deletion, email: charlie@thecurrent.app",
        "All user data will be permanently deleted within a reasonable timeframe after request.",
      ]}
    />
  )
}

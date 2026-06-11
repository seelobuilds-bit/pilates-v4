import type { Metadata } from "next"
import LegalPage from "@/components/legal/legal-page"

export const metadata: Metadata = {
  title: "Privacy Policy | The Current App",
  description: "Privacy Policy for The Current App.",
}

export default function PrivacyPolicyPage() {
  return (
    <LegalPage
      title="Privacy Policy - The Current App"
      subtitle="This policy explains how The Current App handles information for studio owners, teachers, clients, and visitors."
      items={[
        "We collect information needed to operate the service, including name, email address, role, studio membership, login/session data, booking records, class attendance, client records, messages, store/order records, payment metadata, form submissions, and app/device details used for support and security.",
        "If push notifications are enabled, we process device push tokens, platform, app version, build number, and notification category preferences so booking, inbox, and operational alerts can be delivered.",
        "Payment card details are processed by Stripe. The Current App stores payment and subscription metadata needed for receipts, booking records, refunds, reporting, and support, but does not store full card numbers.",
        "We use service providers to run the platform, including hosting, database/storage, payment, email, SMS where enabled, push notification, and analytics providers. These providers process data only to help us operate, secure, support, and improve the service.",
        "We use analytics such as Microsoft Clarity on web surfaces to understand product interaction, diagnose issues, and improve the service. We do not use this data to track users across unrelated companies' apps or websites for advertising.",
        "We do not sell personal data. We may share data when necessary to provide the service, comply with law, protect users, prevent abuse, complete payments, deliver communications, or support a studio account.",
        "Users may request access, correction, or deletion of their data by contacting support@thecurrent.app. Some legal, payment, booking, safety, tax, or dispute records may need to be retained where required by law or legitimate business obligations.",
        "We take reasonable technical and organisational measures to protect user data, including encrypted transport, access controls, and operational safeguards.",
        "Contact us at support@thecurrent.app for privacy questions, support requests, or account deletion requests.",
      ]}
    />
  )
}

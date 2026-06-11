import type { Metadata } from "next"
import LegalPage from "@/components/legal/legal-page"

export const metadata: Metadata = {
  title: "Terms of Service | The Current App",
  description: "Terms of Service for The Current App.",
}

export default function TermsOfServicePage() {
  return (
    <LegalPage
      title="Terms of Service - The Current App"
      subtitle="These terms govern use of The Current App web and mobile services."
      items={[
        "By using The Current App, you agree to use the platform in compliance with applicable laws and the policies of the studio account you access.",
        "The Current App provides software tools for studio bookings, schedules, clients, communications, payments, reporting, content, store, and integrations. Features vary by studio, role, and enabled modules.",
        "Studio owners are responsible for their studio configuration, pricing, client communications, staff access, and the accuracy of information they enter into the platform.",
        "Clients and staff must use their own account credentials and must not access, copy, disrupt, or misuse another person's account or studio data.",
        "Payments, refunds, subscriptions, and cancellations may be processed through Stripe-connected studio accounts and are subject to the studio's policies and any applicable provider terms.",
        "We may suspend or restrict access where needed to protect users, prevent abuse, maintain platform security, comply with law, or investigate suspected misuse.",
        "The service may integrate with third-party providers for payments, email, SMS, push notifications, hosting, analytics, and other operational services. Their services may be subject to their own terms.",
        "For support, privacy, or account deletion requests, contact: support@thecurrent.app.",
      ]}
    />
  )
}

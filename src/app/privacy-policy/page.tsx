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
        "We collect the account, booking, communication, device, and transaction information needed to provide and secure the service, including information supplied through connected services.",
        "We use this information to operate the platform, process bookings and payments, prevent fraud, provide support, meet legal obligations, and improve reliability.",
        "We do not sell personal information. We share the minimum information needed with service providers acting for us or the relevant studio, including payment processors. Current and its studios use Ryft for new payment processing and may retain Stripe for historical transactions, refunds, or subscriptions during migration.",
        "Card details entered into a hosted or embedded payment form are collected by the selected payment processor. Current stores processor-issued customer and payment-method references, card brand and last four digits, transaction status, and consent evidence; it does not intentionally store full card numbers or security codes.",
        "Payment and identity-verification information may be processed for fraud prevention, 3D Secure authentication, marketplace onboarding, payouts, refunds, disputes, and regulatory checks. The processor used for a transaction is recorded so later refunds and support requests are routed correctly.",
        "We retain transaction and audit records for the periods required by law, accounting rules, card-scheme obligations, dispute handling, and legitimate security needs. Deleting an account may not remove records that must be retained for those purposes.",
        "Users may request data deletion at any time by contacting: charlie@thecurrent.app",
        "We take reasonable measures to protect user data.",
        "By using our service, you agree to this policy.",
      ]}
    />
  )
}

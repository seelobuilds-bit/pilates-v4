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
        "We provide software tools for managing bookings, memberships, credits, communication, payments, and integrations. The studio remains responsible for the services it sells, its prices, cancellation terms, tax treatment, and customer support.",
        "Payments may be processed by Ryft or, for historical and migration-period transactions, Stripe. A transaction, saved payment method, refund, dispute, or recurring payment remains associated with the processor and merchant account that originally handled it.",
        "When you choose to save a card or start an auto-renewing plan, you authorise the studio and its payment processor to store a tokenised payment method and make the recurring or unscheduled charges described at checkout. You may withdraw future authorisation, but this does not reverse charges already validly submitted.",
        "Some payments require 3D Secure or another action from the cardholder. Access, credits, bookings, or goods are not finally granted until payment is confirmed by the processor and Current.",
        "Refund timing is affected by the original payment processor, card network, bank, studio policy, and any active dispute. Refunds are sent through the processor and merchant account that handled the original payment.",
        "We are not responsible for misuse of the platform or failures caused solely by third-party services, but we use reconciliation and recovery controls to avoid duplicate charges and lost payment state.",
        "We reserve the right to suspend or terminate accounts that violate our terms.",
        "For support, contact: charlie@thecurrent.app",
      ]}
    />
  )
}

import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Terms & Conditions | The Current App",
  description: "Terms and Conditions for The Current App.",
}

const sections = [
  {
    title: "1. About us",
    paragraphs: [
      "The Current App is a trading name of PV SUNSOLUTIONS LIMITED, an Irish company registered under company number 781811 (\"Current\", \"we\", \"us\" or \"our\"). These Terms & Conditions govern access to and use of our websites, software, mobile applications, studio booking pages and related services (together, the \"Platform\").",
    ],
  },
  {
    title: "2. Who these terms apply to",
    paragraphs: [
      "These terms apply to studio owners and operators, studio staff, instructors, clients who book or buy through the Platform, and other visitors. If you use the Platform for a business or studio, you confirm that you have authority to bind that organisation. A separate proposal, order form or written agreement with us also forms part of your agreement and takes priority if it expressly conflicts with these terms.",
    ],
  },
  {
    title: "3. What the Platform provides",
    paragraphs: [
      "Current provides software and support tools that may include scheduling, class booking, client accounts, class credits, introductory offers, memberships, communications, reporting, digital content, studio stores and payment integrations. Features may vary by studio, plan, location and country, and we may improve or change them over time.",
      "Current does not provide fitness instruction, medical advice or the underlying classes, memberships, goods or studio services offered by an independent studio. The studio is responsible for the accuracy, safety, quality, pricing, availability and delivery of its own offering.",
    ],
  },
  {
    title: "4. Studio purchases and our role",
    paragraphs: [
      "Unless a checkout page expressly identifies PV SUNSOLUTIONS LIMITED as the seller, a contract for a class, credit pack, membership, digital-access period or store product is between the client and the studio shown at checkout. Current supplies the technology used to present and administer that transaction. Each studio is responsible for its descriptions, taxes, fulfilment, cancellation terms and compliance with applicable consumer law.",
    ],
  },
  {
    title: "5. Accounts and acceptable use",
    paragraphs: [
      "You must provide accurate information, keep login details secure and promptly tell us if you suspect unauthorised use. You must not misuse the Platform, interfere with its operation, attempt unauthorised access, upload unlawful or harmful material, infringe another person's rights, scrape the Platform without permission or use it for fraudulent activity.",
      "You are responsible for activity carried out through your account. We may restrict or suspend access where reasonably necessary to protect users, studios, payment systems or the Platform, investigate suspected misuse, or comply with law.",
    ],
  },
  {
    title: "6. Prices, fees and payment",
    paragraphs: [
      "Studios pay Current the software fees set out in their proposal, order form or other written agreement. Unless stated otherwise, fees are exclusive of applicable taxes and are due in the stated currency and billing cycle.",
      "Clients pay the price displayed or confirmed by the relevant studio. Payments may be processed by Stripe or another disclosed payment provider. Card details are handled by the payment provider and may be saved securely for later purchases or authorised recurring payments. Current does not currently add a separate per-booking platform fee to the connected-studio payment flows described on the Platform.",
      "You authorise the relevant seller and payment provider to charge the selected payment method for the amount and currency shown at checkout, including future charges where you have expressly selected an automatically renewing membership or pack. You remain responsible for any valid unpaid amount, chargeback or tax associated with your own use.",
    ],
  },
  {
    title: "7. Bookings, credits and memberships",
    paragraphs: [
      "A booking is not confirmed until the Platform shows confirmation and, where payment is required, payment has succeeded or a valid credit has been applied. Availability can change until confirmation. Studios may set booking windows, capacity limits, eligibility rules, expiry dates and location restrictions.",
      "Class credits, packs and introductory offers have no cash value and may be subject to the studio terms shown when purchased. Memberships may provide a stated number of credits during each billing period. Unused credits do not roll over unless the studio expressly says they do.",
      "Where recurring billing is offered, the price, billing interval and renewal basis will be shown before purchase. You authorise future charges until cancellation. Cancelling renewal stops future billing but does not automatically reverse a charge for a period that has already begun. Any remaining access or credits are governed by the studio's terms and our Refund Policy.",
    ],
  },
  {
    title: "8. Cancellations and refunds",
    paragraphs: [
      "Customer-cancelled class bookings normally return one class credit to the client's account rather than a cash refund. Studio cancellation windows, no-show rules, product returns and subscription cancellations are governed by the applicable studio terms and our Refund Policy. Nothing in these terms limits rights that cannot lawfully be excluded.",
    ],
  },
  {
    title: "9. Health, safety and studio rules",
    paragraphs: [
      "Clients are responsible for deciding whether a class or activity is suitable for them and should seek professional medical advice where appropriate. Clients must follow the studio's safety instructions, waivers and conduct rules. Studios remain responsible for their premises, instructors and delivery of services.",
    ],
  },
  {
    title: "10. Content and intellectual property",
    paragraphs: [
      "The Platform, its software, branding and original content are owned by or licensed to Current. We grant users a limited, non-exclusive and revocable right to use the Platform for its intended purpose. You may not copy, resell, reverse engineer or create derivative works from the Platform except where law permits.",
      "You retain ownership of content you upload and give us the permissions reasonably required to host, process, display and transmit it in order to provide the Platform. You confirm that you have the right to provide that content.",
    ],
  },
  {
    title: "11. Privacy and communications",
    paragraphs: [
      "We process personal data as described in our Privacy Policy. Studios may separately control client data and communications relating to their services. Service messages, such as booking confirmations, security notices and payment receipts, may be sent where necessary to perform the service. Marketing communications are subject to applicable consent and opt-out requirements.",
    ],
  },
  {
    title: "12. Third-party services and availability",
    paragraphs: [
      "The Platform relies on third parties such as payment processors, hosting providers, email services and app stores. Their own terms may apply. We aim to provide a reliable service but cannot promise that the Platform will always be uninterrupted or error-free. We may carry out maintenance, make security changes or withdraw a feature where reasonably required.",
    ],
  },
  {
    title: "13. Ending the agreement",
    paragraphs: [
      "You may stop using the Platform at any time. Studios may end their Current service in accordance with their order form or written agreement. Ending access does not cancel amounts already due, a booking contract with a studio, or a recurring payment unless the relevant cancellation process has also been completed.",
      "We may suspend or end access for a material or repeated breach, non-payment, unlawful use, security risk or where we are required to do so by law. Where reasonably possible, we will give notice and an opportunity to remedy the issue.",
    ],
  },
  {
    title: "14. Liability",
    paragraphs: [
      "Nothing in these terms excludes or limits liability for fraud, fraudulent misrepresentation, death or personal injury caused by negligence, wilful misconduct, or any liability or statutory right that cannot legally be excluded or limited.",
      "To the fullest extent permitted by law, Current is not responsible for an independent studio's acts, omissions, classes, premises, products or content, or for indirect or consequential business losses. For a business user's claim arising from the Platform, our total aggregate liability is limited to the fees that business paid to Current during the 12 months before the event giving rise to the claim.",
    ],
  },
  {
    title: "15. Changes to these terms",
    paragraphs: [
      "We may update these terms to reflect changes to the Platform, our business or the law. We will post the updated version here and update the date below. Where a change materially affects an existing paid service, we will give reasonable notice where required.",
    ],
  },
  {
    title: "16. Governing law",
    paragraphs: [
      "These terms are governed by the laws of Ireland and the Irish courts have jurisdiction, except that a consumer may also rely on mandatory protections and bring proceedings available under the laws of the country where they live.",
    ],
  },
  {
    title: "17. Contact",
    paragraphs: [
      "Questions about these terms or the Current service can be sent to support@thecurrent.app. Questions about a particular class, membership, refund or studio product should normally be sent to the studio identified on the booking page or receipt.",
    ],
  },
]

export default function TermsOfServicePage() {
  return (
    <main className="min-h-screen bg-stone-50 px-6 py-16 text-stone-900">
      <article className="mx-auto max-w-3xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm sm:p-12">
        <header className="mb-10 border-b border-stone-200 pb-8">
          <Link href="/" className="text-sm font-medium text-stone-500 transition hover:text-stone-900">
            The Current App
          </Link>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">
            Terms &amp; Conditions
          </h1>
          <p className="mt-3 text-base leading-7 text-stone-600">
            PV SUNSOLUTIONS LIMITED, trading as The Current App
          </p>
          <p className="mt-2 text-sm text-stone-500">Effective and last updated: 15 July 2026</p>
        </header>

        <div className="space-y-8">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-xl font-semibold tracking-tight text-stone-900">{section.title}</h2>
              <div className="mt-3 space-y-3">
                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph} className="text-base leading-7 text-stone-700">
                    {paragraph}
                  </p>
                ))}
              </div>
              {section.title === "8. Cancellations and refunds" ? (
                <p className="mt-3 text-base leading-7 text-stone-700">
                  Read our{" "}
                  <Link href="/refund-policy" className="font-medium underline underline-offset-4">
                    Refund Policy
                  </Link>
                  .
                </p>
              ) : null}
            </section>
          ))}
        </div>
      </article>
    </main>
  )
}

import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Refund Policy | The Current App",
  description: "Refund and cancellation policy for payments made through The Current App.",
}

const sections = [
  {
    title: "1. Scope of this policy",
    paragraphs: [
      "This Refund Policy explains how cancellations, credits, returns and refunds are handled when you pay PV SUNSOLUTIONS LIMITED, trading as The Current App (\"Current\", \"we\", \"us\" or \"our\"), or when you pay an independent studio using the Current platform.",
      "It should be read with our Terms & Conditions and any studio-specific terms displayed before purchase. Nothing in this policy limits a right or remedy that cannot lawfully be excluded.",
    ],
  },
  {
    title: "2. Identify the seller",
    paragraphs: [
      "For Current software fees shown on a studio proposal, order form or Current invoice, the seller is PV SUNSOLUTIONS LIMITED. For a class, introductory offer, class-credit pack, membership, digital-access period or store product, the seller is normally the studio identified on the booking page, checkout or receipt. Current provides the booking and payment technology but does not deliver the studio's underlying class, service or product.",
      "Refund decisions for studio purchases are therefore made under this policy, the studio's disclosed cancellation or returns terms, and applicable law. Current may provide the studio with the technical tools to issue the refund or restore a credit.",
    ],
  },
  {
    title: "3. Current software subscriptions and fees",
    paragraphs: [
      "A studio can cancel or change its Current service in accordance with its proposal, order form or other written agreement. Unless that agreement says otherwise, cancellation stops the next renewal and service continues until the end of the period already paid for.",
      "Fees for a billing period that has already started are generally non-refundable. We will, however, review a request involving a duplicate or incorrect charge, a material service failure that we cannot remedy within a reasonable time, an agreed service credit, or a cancellation or refund right required by law. Any approved refund may be reduced to reflect service already supplied where the law permits.",
    ],
  },
  {
    title: "4. Class bookings",
    paragraphs: [
      "Each studio sets a cancellation cutoff for its classes. The applicable window is shown in the booking flow or otherwise communicated by the studio. If a client cancels at or before that cutoff, the normal outcome is a full refund of the cash attributable to that booking or restoration of the credit used to book it. If a client cancels after the cutoff or does not attend, the payment or credit may be forfeited and no refund may be due, subject always to applicable law.",
      "If a class is cancelled by the studio, the studio will normally restore or provide a replacement class credit and may instead issue a cash refund where its terms or applicable law require it. Contact the studio if the offered remedy is not suitable or if you believe a cash refund is legally due.",
    ],
  },
  {
    title: "5. Introductory offers and class-credit packs",
    paragraphs: [
      "Introductory offers and prepaid packs may have eligibility rules, location restrictions and expiry dates disclosed at purchase. Used or expired credits are not normally refundable. A studio may approve a refund for wholly unused credits, a duplicate purchase, a service it cannot provide, or another circumstance covered by its terms or applicable law.",
      "Where a client has opted into automatic pack renewal, cancelling auto-renew stops future renewal charges. It does not normally refund a pack already issued or affect valid unused credits before their stated expiry date.",
    ],
  },
  {
    title: "6. Memberships and other recurring payments",
    paragraphs: [
      "A client may cancel future membership renewal using the account controls provided or by contacting the studio. Unless the studio's terms or applicable law say otherwise, cancellation takes effect at the end of the current paid period, future charges stop, and charges for a period that has already begun are not refunded merely because some access or credits were unused.",
      "We or the studio will review duplicate or incorrect renewal charges, a renewal taken after an effective cancellation, a material failure to provide the paid service, or another statutory refund request. Separate digital-access periods are charged for the period shown at checkout; they do not automatically renew unless the checkout expressly says that they do.",
    ],
  },
  {
    title: "7. Studio store purchases",
    paragraphs: [
      "Returns for merchandise are handled by the selling studio under the returns information shown in its store. The studio will honour any statutory cooling-off or change-of-mind right that applies to an online purchase. Outside such a right, a completed purchase is not refundable simply because the customer no longer wants it unless the studio offers that option. This does not affect legal rights relating to faulty, damaged, misdescribed, missing or undelivered goods.",
      "Where a return is approved, the studio may require the item to be unused and returned within the stated period. Original delivery charges and return costs are handled under the studio's terms and applicable law.",
    ],
  },
  {
    title: "8. How to request a refund",
    paragraphs: [
      "For a studio purchase, contact the studio shown on the booking page or receipt first. Include the account email, purchase date, class or product, amount, currency, payment or booking reference, and the reason for the request. Do not send full card details.",
      "For a Current software fee, or if you cannot identify or reach the studio, email support@thecurrent.app with the same information. We will acknowledge the request and either review it or route it to the responsible studio.",
    ],
  },
  {
    title: "9. Method and timing of approved refunds",
    paragraphs: [
      "Approved card refunds are submitted to the original payment method and in the original currency. We or the studio will submit an approved refund without undue delay. Banks and card networks commonly take approximately 5–10 business days after submission to display the funds, although the exact timing is outside our control.",
      "A refund cannot be sent to a different card or bank account solely on request. If the original payment method is closed, the customer's bank normally routes the refund and should be contacted for assistance.",
    ],
  },
  {
    title: "10. Chargebacks and suspected fraud",
    paragraphs: [
      "Please contact the studio or Current promptly about an unrecognised, duplicate or disputed charge so it can be investigated. This does not remove any right to contact your bank or card provider. Fraudulent refund or chargeback requests may lead to account restriction and may be reported where required by law.",
    ],
  },
  {
    title: "11. Consumer rights",
    paragraphs: [
      "Mandatory consumer protections continue to apply. Depending on the buyer, seller, product and circumstances, these may include cancellation rights for an online purchase and remedies where a service or digital service is not supplied with reasonable care, is not as described, or cannot be provided. Exceptions or deductions may apply where a service was requested to begin during a cancellation period or has already been fully performed.",
    ],
  },
  {
    title: "12. Changes and contact",
    paragraphs: [
      "We may update this policy to reflect changes to the Platform, studio payment options or the law. The latest version will be posted here with its effective date. Questions about this policy can be sent to support@thecurrent.app.",
    ],
  },
]

export default function RefundPolicyPage() {
  return (
    <main className="min-h-screen bg-stone-50 px-6 py-16 text-stone-900">
      <article className="mx-auto max-w-3xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm sm:p-12">
        <header className="mb-10 border-b border-stone-200 pb-8">
          <Link href="/" className="text-sm font-medium text-stone-500 transition hover:text-stone-900">
            The Current App
          </Link>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Refund Policy</h1>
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
              {section.title === "1. Scope of this policy" ? (
                <p className="mt-3 text-base leading-7 text-stone-700">
                  Read our{" "}
                  <Link href="/terms-of-service" className="font-medium underline underline-offset-4">
                    Terms &amp; Conditions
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

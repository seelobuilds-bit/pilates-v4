import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Privacy Policy | The Current App",
  description: "How The Current App collects, uses, shares, and protects personal data.",
}

const sections = [
  {
    title: "1. Who we are",
    paragraphs: [
      "The Current App is a trading name of PV SUNSOLUTIONS LIMITED, an Irish company registered under company number 781811 (\"Current\", \"we\", \"us\" or \"our\"). We provide studio-management software, websites, booking pages and mobile applications to independent fitness and wellness studios.",
      "For data needed to operate the CURRENT platform and user accounts, PV SUNSOLUTIONS LIMITED acts as a controller. A studio may also be a separate controller for its client records, classes, memberships, communications, waivers and other studio services. Contact the studio shown in your app or booking receipt for questions about its own use of your data.",
    ],
  },
  {
    title: "2. Information we process",
    paragraphs: [
      "Account and contact data may include your name, email address, phone number, role, login credentials in protected form, studio relationship and account identifiers.",
      "Studio-service data may include class bookings, attendance, cancellations, waitlists, credits, memberships, purchase history, invoices, receipts, store orders, gift vouchers (including the name, email address and message entered for the person receiving a gift), messages, preferences, forms, waivers and content progress where those features are enabled by your studio.",
      "Payment data may include the amount, currency, status, provider, transaction reference, refund history and limited card details such as brand and last four digits. Full card numbers and card security codes are handled by the selected payment provider, such as Stripe, Mollie or another provider disclosed at checkout, and are not stored by CURRENT.",
      "App and device data may include push notification tokens, device or installation identifiers, app version, operating system, security events, diagnostic logs and product interactions needed to operate and protect the service.",
      "Website analytics may include pages viewed, approximate location derived from network information, browser/device information, referral source and interaction data. CURRENT uses first-party analytics and Microsoft Clarity on production web pages to understand performance and usability. The native iOS apps do not use data for cross-company advertising tracking.",
    ],
  },
  {
    title: "3. Why we use information",
    paragraphs: [
      "We use personal data to create and secure accounts; show the correct studio; provide bookings, credits, memberships, purchases and digital content; process and reconcile payments and refunds; send service messages and requested notifications; provide support; prevent fraud, duplicate charges and misuse; maintain audit records; improve reliability and usability; and comply with legal obligations.",
      "Our legal bases may include performing a contract, taking steps requested before a contract, complying with law, our legitimate interests in operating and securing the service, and consent where the law requires it. Marketing messages are subject to applicable consent and opt-out rules.",
    ],
  },
  {
    title: "4. Who receives information",
    paragraphs: [
      "We share data only as needed with the studio connected to your account; payment processors and merchant providers; hosting, database, email, messaging, notification, analytics and support suppliers; professional advisers; and public authorities or other parties when required by law or necessary to protect rights, safety and security.",
      "Breeze, the assistant for studio owners, uses AI from Anthropic, PBC. When a studio owner asks Breeze something, the question and the studio information needed to answer it (for example classes, bookings, attendance, client names, payments and notes the studio has written) are sent to Anthropic so it can work out the answer. Breeze can't see passwords or card details, and client email addresses and phone numbers are hidden from it. Anthropic handles this information for us under its business terms and does not use it to train its AI models. Breeze is only used when a studio owner chooses to use it: the app asks the owner's permission before the first question, and the owner can withdraw it at any time.",
      "We do not sell personal data. We do not share native-app data for third-party advertising or track users across other companies' apps and websites for advertising purposes. Suppliers must process data under appropriate contractual and security obligations.",
    ],
  },
  {
    title: "5. Saved payment methods and recurring payments",
    paragraphs: [
      "A payment provider may securely save a payment method when you choose that option or agree to an automatically renewing membership or pack. CURRENT stores provider references needed to request an authorised payment; it does not receive the full card number. Recurring terms, amount, interval and cancellation basis are shown before consent. Changing a studio's payment provider may require a new customer authorisation because saved card details are generally not portable between providers.",
    ],
  },
  {
    title: "6. Retention and deletion",
    paragraphs: [
      "We keep personal data only for as long as needed for the service and the purposes above. Retention depends on the record and may continue after account closure where necessary for legal, security, payment, tax, dispute, safety, booking or audit obligations. Backups are protected and expire through controlled rotation.",
      "You can delete your account directly in the app from Profile > Delete account. Confirmation immediately disables sign-in, removes the personal profile, withdraws marketing consent, revokes saved-payment authority and stops active renewals. No email or support request is required. Some transaction, refund, tax, fraud-prevention and signed-waiver records may be retained where legally required.",
    ],
  },
  {
    title: "7. Security and international processing",
    paragraphs: [
      "We use reasonable technical and organisational safeguards, including access controls, encrypted connections, protected credentials, tenant separation and payment-provider tokenisation. No system can guarantee absolute security. Tell us promptly if you believe an account has been compromised.",
      "Our suppliers may process data outside your country. Where required, we use recognised transfer safeguards and contractual protections. Anthropic, which powers Breeze, may process information in the United States.",
    ],
  },
  {
    title: "8. Your choices and rights",
    paragraphs: [
      "Depending on where you live, you may have rights to access, correct, delete, restrict or object to processing, receive a portable copy, withdraw consent and complain to a data-protection authority. These rights can be limited where another legal obligation applies. You can disable app notifications in device settings and unsubscribe from marketing without stopping essential service messages.",
      "For privacy requests, email support@thecurrent.app and identify the studio connected to your account. We may need to verify your identity before disclosing or changing personal data. You may also contact the Irish Data Protection Commission or your local supervisory authority.",
    ],
  },
  {
    title: "9. Children and changes",
    paragraphs: [
      "The platform is not directed to children who cannot lawfully provide their own consent. Studios are responsible for obtaining any parent or guardian permissions required for younger clients.",
      "We may update this policy when the platform, suppliers or law changes. We will post the current version here and give additional notice where a material change requires it.",
    ],
  },
]

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-stone-50 px-6 py-16 text-stone-900">
      <article className="mx-auto max-w-3xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm sm:p-12">
        <header className="mb-10 border-b border-stone-200 pb-8">
          <Link href="/" className="text-sm font-medium text-stone-500 transition hover:text-stone-900">
            The Current App
          </Link>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Privacy Policy</h1>
          <p className="mt-3 text-base leading-7 text-stone-600">PV SUNSOLUTIONS LIMITED, trading as The Current App</p>
          <p className="mt-2 text-sm text-stone-500">Effective and last updated: 1 December 2026</p>
        </header>

        <div className="space-y-8">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-xl font-semibold tracking-tight">{section.title}</h2>
              <div className="mt-3 space-y-3">
                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph} className="text-base leading-7 text-stone-700">{paragraph}</p>
                ))}
              </div>
              {section.title === "6. Retention and deletion" ? (
                <p className="mt-3 text-base leading-7 text-stone-700">
                  Read the <Link href="/data-deletion" className="font-medium underline underline-offset-4">Data Deletion page</Link>.
                </p>
              ) : null}
            </section>
          ))}
        </div>
      </article>
    </main>
  )
}

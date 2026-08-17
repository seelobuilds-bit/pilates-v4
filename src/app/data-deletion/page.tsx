import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Account and Data Deletion | The Current App",
  description: "How to request deletion of a CURRENT account and associated personal data.",
}

export default function DataDeletionPage() {
  return (
    <main className="min-h-screen bg-stone-50 px-6 py-16 text-stone-900">
      <article className="mx-auto max-w-3xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm sm:p-12">
        <header className="mb-10 border-b border-stone-200 pb-8">
          <Link href="/" className="text-sm font-medium text-stone-500 transition hover:text-stone-900">The Current App</Link>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Account and Data Deletion</h1>
          <p className="mt-3 text-base leading-7 text-stone-600">Request closure of your CURRENT account and deletion of associated personal data.</p>
          <p className="mt-2 text-sm text-stone-500">Last updated: 17 August 2026</p>
        </header>

        <div className="space-y-8 text-base leading-7 text-stone-700">
          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Request from the app</h2>
            <p className="mt-3">Open Profile in the Reformed or Riverflow app and use its account-deletion link. After signing in on the secure studio account page, submit the deletion request for that studio account.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Request by email</h2>
            <p className="mt-3">Email <a className="font-medium underline underline-offset-4" href="mailto:support@thecurrent.app">support@thecurrent.app</a> from the address used for your account. Include your name and studio. Do not send a password, full card number, card security code or identity document unless our support team specifically requests a secure verification step.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">What happens next</h2>
            <p className="mt-3">We verify that the requester controls the account, identify records held by CURRENT and, where needed, coordinate with the studio that controls its own client records. We then close or anonymise the account and delete eligible personal data. We normally complete a verified request within 30 days, subject to applicable law and any permitted extension.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Information that may be retained</h2>
            <p className="mt-3">Some information may be retained where required for legal, security, payment, tax, dispute, safety, booking or audit obligations. We minimise and restrict access to retained records. Protected backups expire through their normal rotation. A studio or payment provider may independently need to keep transaction or service records and should be contacted separately for data it controls.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Before deleting</h2>
            <p className="mt-3">Account deletion may remove access to bookings, unused credits, membership information, receipts, messages and digital content. Cancelling or deleting an account does not by itself reverse a completed payment or settle an outstanding amount. Contact the studio first if you need a refund, membership cancellation or copy of a receipt.</p>
          </section>

          <p className="border-t border-stone-200 pt-6 text-sm text-stone-500">
            See also our <Link href="/privacy-policy" className="font-medium underline underline-offset-4">Privacy Policy</Link> and <Link href="/support" className="font-medium underline underline-offset-4">Support page</Link>.
          </p>
        </div>
      </article>
    </main>
  )
}

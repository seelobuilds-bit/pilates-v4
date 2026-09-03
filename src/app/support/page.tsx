import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Support | The Current App",
  description: "Support for CURRENT, Reformed Pilates Studio and Riverflow mobile apps.",
}

export default function SupportPage() {
  return (
    <main className="min-h-screen bg-stone-50 px-6 py-16 text-stone-900">
      <article className="mx-auto max-w-3xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm sm:p-12">
        <header className="mb-10 border-b border-stone-200 pb-8">
          <Link href="/" className="text-sm font-medium text-stone-500 transition hover:text-stone-900">The Current App</Link>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Support</h1>
          <p className="mt-3 text-base leading-7 text-stone-600">Help with CURRENT and the Reformed or Riverflow mobile app.</p>
        </header>

        <div className="space-y-8 text-base leading-7 text-stone-700">
          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">App and account support</h2>
            <p className="mt-3">Email <a className="font-medium underline underline-offset-4" href="mailto:support@thecurrent.app">support@thecurrent.app</a>. Include the studio name, your account email, device model, iOS version, app version and a short description of what happened. Do not send passwords or full payment-card details.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Bookings, classes, memberships and refunds</h2>
            <p className="mt-3">Contact the studio shown in the app or on your receipt first. The studio controls its timetable, class rules, attendance, credits, memberships, cancellations and refund decisions. CURRENT support can help investigate a technical or payment-status issue but cannot promise a refund on a studio&apos;s behalf.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Payment safety</h2>
            <p className="mt-3">If a payment is processing or the app says it needs manual review, do not try to pay again. Send the studio or CURRENT support the date, amount and any payment reference shown so the existing attempt can be checked without risking a duplicate charge.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Privacy and account deletion</h2>
            <p className="mt-3">Delete your account directly from Profile &gt; Delete account in the app. The action completes in-app after confirmation and does not require support. Read our <Link href="/data-deletion" className="font-medium underline underline-offset-4">Account and Data Deletion instructions</Link> for details about legally retained records. Privacy questions can also be sent to support@thecurrent.app.</p>
          </section>

          <p className="border-t border-stone-200 pt-6 text-sm text-stone-500">
            Read our <Link href="/privacy-policy" className="font-medium underline underline-offset-4">Privacy Policy</Link>, <Link href="/terms-of-service" className="font-medium underline underline-offset-4">Terms &amp; Conditions</Link> and <Link href="/refund-policy" className="font-medium underline underline-offset-4">Refund Policy</Link>.
          </p>
        </div>
      </article>
    </main>
  )
}

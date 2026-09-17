import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Delete your Reformed Pilates Studio or Riverflow account | The Current App",
  description: "How to delete a Reformed Pilates Studio or Riverflow app account and associated personal data. Apps published by Pv Sunsolutions Limited, trading as The Current App.",
}

export default function DataDeletionPage() {
  return (
    <main className="min-h-screen bg-stone-50 px-6 py-16 text-stone-900">
      <article className="mx-auto max-w-3xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm sm:p-12">
        <header className="mb-10 border-b border-stone-200 pb-8">
          <Link href="/" className="text-sm font-medium text-stone-500 transition hover:text-stone-900">The Current App</Link>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Account and Data Deletion</h1>
          <p className="mt-3 text-base leading-7 text-stone-600">Permanently close your Reformed Pilates Studio or Riverflow account and delete associated personal data.</p>
          <p className="mt-2 text-sm text-stone-500">Last updated: 17 September 2026</p>
        </header>

        <div className="space-y-8 text-base leading-7 text-stone-700">
          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Apps covered by this page</h2>
            <p className="mt-3">This page applies to accounts created in the following mobile apps, published on Google Play and the App Store by Pv Sunsolutions Limited, trading as The Current App:</p>
            <ul className="mt-3 list-disc space-y-1 pl-6">
              <li><strong className="font-semibold text-stone-900">Reformed Pilates Studio</strong> (com.reformedpilates.app)</li>
              <li><strong className="font-semibold text-stone-900">Riverflow</strong> (com.riverflowpilates.app)</li>
            </ul>
            <p className="mt-3">Both apps run on the CURRENT platform, so the steps below are the same for each.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Delete from the app</h2>
            <p className="mt-3">Sign in, open Profile, choose Delete account, and confirm. The app completes the deletion directly; you do not need to email support, visit another website, create another account, or add another password.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Request deletion without the app</h2>
            <p className="mt-3">If you no longer have the app installed, email <a className="font-medium underline underline-offset-4" href="mailto:support@thecurrent.app?subject=Account%20deletion%20request">support@thecurrent.app</a> from the email address on your account with the subject &ldquo;Account deletion request&rdquo; and tell us which app the account belongs to (Reformed Pilates Studio or Riverflow). We confirm the request with you by email and delete the account and associated personal data within 30 days.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Privacy help</h2>
            <p className="mt-3">The in-app option is the fastest way to delete an account. For a separate privacy question or data-access request, email <a className="font-medium underline underline-offset-4" href="mailto:support@thecurrent.app">support@thecurrent.app</a>. Support is not required to complete in-app account deletion.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">What happens when you confirm</h2>
            <p className="mt-3">Your sign-in is disabled immediately, your profile identity and contact details are removed, marketing consent is withdrawn, push devices and saved-payment authority are revoked, and active renewals are stopped. You are then signed out. The action cannot be undone.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Information that may be retained</h2>
            <p className="mt-3">Some information may be retained where required for legal, security, payment, tax, dispute, safety, booking or audit obligations. We minimise and restrict access to retained records. Protected backups expire through their normal rotation. A studio or payment provider may independently need to keep transaction or service records and should be contacted separately for data it controls.</p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Before deleting</h2>
            <p className="mt-3">Account deletion removes access to bookings, unused credits, membership information, receipts, messages and digital content. It stops active renewals but does not reverse a completed payment or settle an outstanding amount. Download anything you need and contact the studio about any refund before deleting.</p>
          </section>

          <p className="border-t border-stone-200 pt-6 text-sm text-stone-500">
            See also our <Link href="/privacy-policy" className="font-medium underline underline-offset-4">Privacy Policy</Link> and <Link href="/support" className="font-medium underline underline-offset-4">Support page</Link>.
          </p>
        </div>
      </article>
    </main>
  )
}

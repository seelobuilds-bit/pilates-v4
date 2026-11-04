import type { Metadata } from "next"
import Link from "next/link"
import { deletionCodeSecret, readDeletionConfirmationCode } from "@/lib/social/meta-signed-request"

export const metadata: Metadata = {
  title: "Instagram data deletion status | The Current App",
  description: "Check the status of a request to delete the Instagram data held by The Current App (CURRENT).",
  robots: { index: false },
}

export const dynamic = "force-dynamic"

function formatDate(value: Date) {
  return new Intl.DateTimeFormat("en-IE", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Dublin" }).format(value)
}

export default async function InstagramDataDeletionStatusPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string | string[] }>
}) {
  const params = await searchParams
  const code = Array.isArray(params.code) ? params.code[0] : params.code
  const status = code ? readDeletionConfirmationCode(code, deletionCodeSecret()) : null

  return (
    <main className="min-h-screen bg-stone-50 px-6 py-16 text-stone-900">
      <article className="mx-auto max-w-3xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm sm:p-12">
        <header className="mb-10 border-b border-stone-200 pb-8">
          <Link href="/" className="text-sm font-medium text-stone-500 transition hover:text-stone-900">The Current App</Link>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Instagram data deletion</h1>
          <p className="mt-3 text-base leading-7 text-stone-600">
            Status of a request, made through Instagram, to delete the data CURRENT holds about an Instagram account.
          </p>
        </header>

        <div className="space-y-8 text-base leading-7 text-stone-700">
          {status ? (
            <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
              <h2 className="text-xl font-semibold tracking-tight text-emerald-900">Completed</h2>
              <p className="mt-3 text-emerald-900">
                Confirmation code <strong className="font-mono">{code?.toUpperCase()}</strong> was received and completed on {formatDate(status.handledAt)} (Irish time).
              </p>
              <p className="mt-3 text-emerald-900">
                {status.removed > 0
                  ? "The Instagram connection, its saved login, its automation settings and the Instagram messages CURRENT had stored for it have been deleted."
                  : "CURRENT held no Instagram data for this account, so there was nothing to delete."}
              </p>
            </section>
          ) : (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
              <h2 className="text-xl font-semibold tracking-tight text-amber-900">Code not recognised</h2>
              <p className="mt-3 text-amber-900">
                {code
                  ? "We could not find a request with this confirmation code. Check that the whole code was copied."
                  : "Open this page from the link Instagram gave you, which includes your confirmation code."}
              </p>
            </section>
          )}

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">What is deleted</h2>
            <p className="mt-3">
              When a studio or teacher connects Instagram to CURRENT we store the account&apos;s name, profile picture, follower
              counts, the login Instagram gives us, the automation settings made for it and the Instagram messages it received
              through CURRENT. A deletion request removes all of these straight away. Stories a studio already posted stay on
              Instagram; delete them in Instagram if you no longer want them.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold tracking-tight text-stone-900">Questions</h2>
            <p className="mt-3">
              Email <a className="font-medium underline underline-offset-4" href="mailto:support@thecurrent.app">support@thecurrent.app</a> with
              your confirmation code. For other data CURRENT holds, see <Link className="font-medium underline underline-offset-4" href="/data-deletion">Account and Data Deletion</Link>.
            </p>
          </section>
        </div>
      </article>
    </main>
  )
}

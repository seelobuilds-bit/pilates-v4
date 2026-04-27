import Link from "next/link"

type LegalPageProps = {
  title: string
  subtitle: string
  items: string[]
}

export default function LegalPage({ title, subtitle, items }: LegalPageProps) {
  return (
    <main className="min-h-screen bg-stone-50 px-6 py-16 text-stone-900">
      <div className="mx-auto max-w-3xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm sm:p-12">
        <div className="mb-8">
          <Link href="/" className="text-sm font-medium text-stone-500 transition hover:text-stone-900">
            The Current App
          </Link>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
          <p className="mt-3 text-base leading-7 text-stone-600">{subtitle}</p>
        </div>

        <div className="space-y-4">
          {items.map((item) => (
            <p key={item} className="text-base leading-7 text-stone-700">
              {item}
            </p>
          ))}
        </div>
      </div>
    </main>
  )
}

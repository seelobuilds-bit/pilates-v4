import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { AccountancyPage } from "@/components/accountancy/accountancy-page"
import { isAccountancyOn } from "@/lib/accountancy/access"
import { loadStudioBusinesses } from "@/lib/accountancy/load-businesses"
import { getSession } from "@/lib/session"

export const dynamic = "force-dynamic"

function Notice({ text }: { text: string }) {
  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href="/studio/reports" className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to reports
        </Link>
        <div className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-700">{text}</div>
      </div>
    </div>
  )
}

export default async function StudioAccountancyPage() {
  const session = await getSession()
  const studioId = session?.user?.studioId
  if (!studioId || session?.user?.role !== "OWNER") {
    return <Notice text="Accountancy is only open to the studio owner." />
  }
  if (!(await isAccountancyOn(studioId))) {
    return <Notice text="Accountancy is not switched on for your studio yet. Ask CURRENT to turn it on." />
  }
  const { studioName, businesses } = await loadStudioBusinesses(studioId)
  return <AccountancyPage studioName={studioName} businesses={businesses} />
}

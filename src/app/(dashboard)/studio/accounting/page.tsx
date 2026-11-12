import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { AccountancyPage } from "@/components/accountancy/accountancy-page"
import { isAccountancyOn } from "@/lib/accountancy/access"
import { loadStudioBusinesses } from "@/lib/accountancy/load-businesses"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

export const dynamic = "force-dynamic"

// Commerce > Accounting (was Reports > Accountancy until 12 Nov 2026; that address forwards here).
function Notice({ text }: { text: string }) {
  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href="/studio" className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to dashboard
        </Link>
        <div className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-700">{text}</div>
      </div>
    </div>
  )
}

export default async function StudioAccountingPage() {
  const session = await getSession()
  const studioId = session?.user?.studioId
  if (!studioId || session?.user?.role !== "OWNER") {
    return <Notice text="Accounting is only open to the studio owner." />
  }
  // Accounting reads its figures through Reports, so it needs both switched on (it used to sit
  // on the Reports page, which hid it the same way).
  const [accountancyOn, modules] = await Promise.all([isAccountancyOn(studioId), getStudioModuleAccess(studioId)])
  if (!accountancyOn || !modules.reportsEnabled) {
    return <Notice text="Accounting is not switched on for your studio yet. Ask CURRENT to turn it on." />
  }
  const { studioName, businesses } = await loadStudioBusinesses(studioId)
  return <AccountancyPage studioName={studioName} businesses={businesses} />
}

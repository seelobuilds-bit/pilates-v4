import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { AdsPage } from "@/components/ads/ads-page"
import { isAdsOn } from "@/lib/ads/access"
import { getSession } from "@/lib/session"

export const dynamic = "force-dynamic"

// Marketing > Ads. Open only to the studio owner, and only once CURRENT has switched on
// "Ads: clip library and edit plans" for the studio (off everywhere by default). The Marketing
// layout above has already checked that Marketing itself is on.
function Notice({ text }: { text: string }) {
  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href="/studio/marketing" className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Marketing
        </Link>
        <div className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-700">{text}</div>
      </div>
    </div>
  )
}

export default async function StudioAdsPage() {
  const session = await getSession()
  const studioId = session?.user?.studioId
  if (!studioId || session?.user?.role !== "OWNER") {
    return <Notice text="Ads is only open to the studio owner." />
  }
  if (!(await isAdsOn(studioId))) {
    return <Notice text="Ads is not switched on for your studio yet. Ask CURRENT to turn it on." />
  }
  return <AdsPage />
}

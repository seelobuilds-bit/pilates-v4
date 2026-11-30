import { adsErrorResponse, adsJson, isAdsOwner, isMissingAdsTables, requireAdsOwner } from "@/lib/ads/access"
import { adsSetup, listClips } from "@/lib/ads/clips"
import { listPlans } from "@/lib/ads/plans"

export const dynamic = "force-dynamic"

// GET: everything Marketing > Ads shows: the clip library, the edit plans and what's set up.
export async function GET() {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    const [clips, plans] = await Promise.all([listClips(owner.studioId), listPlans(owner.studioId)])
    return adsJson({ schemaReady: true, setup: adsSetup(), clips, ...plans })
  } catch (error) {
    if (isMissingAdsTables(error)) return adsJson({ schemaReady: false, setup: adsSetup(), clips: [], plans: [], runs: [] })
    return adsErrorResponse(error)
  }
}

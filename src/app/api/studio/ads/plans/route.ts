import type { NextRequest } from "next/server"
import { adsErrorResponse, adsJson, isAdsOwner, requireAdsOwner } from "@/lib/ads/access"
import { listPlans, writePlans } from "@/lib/ads/plans"

export const dynamic = "force-dynamic"
// Writing a set of plans is one AI call of up to about two minutes, with one retry.
export const maxDuration = 300

// POST { goal, offer?, audience?, lengthSeconds? }: write a fresh set of edit plans from the
// tagged clips. Waits for the answer, then returns every plan.
export async function POST(request: NextRequest) {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    const result = await writePlans(owner, await request.json().catch(() => null))
    return adsJson({ ...result, ...(await listPlans(owner.studioId)) }, 201)
  } catch (error) {
    return adsErrorResponse(error)
  }
}

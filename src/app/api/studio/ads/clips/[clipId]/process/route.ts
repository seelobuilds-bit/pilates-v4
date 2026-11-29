import type { NextRequest } from "next/server"
import { adsErrorResponse, adsJson, isAdsOwner, requireAdsOwner } from "@/lib/ads/access"
import { advanceClip } from "@/lib/ads/clips"

export const dynamic = "force-dynamic"
// Tagging a clip is one AI call of up to about 50 seconds, with one retry.
export const maxDuration = 120

// POST: move a clip one step on (collect its words, then tag it). The page calls this until
// the clip is ready; calling it again does no harm.
export async function POST(_request: NextRequest, context: { params: Promise<{ clipId: string }> }) {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    const { clipId } = await context.params
    return adsJson({ clip: await advanceClip(owner, clipId) })
  } catch (error) {
    return adsErrorResponse(error)
  }
}

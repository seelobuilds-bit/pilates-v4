import type { NextRequest } from "next/server"
import { adsErrorResponse, adsJson, isAdsOwner, requireAdsOwner } from "@/lib/ads/access"
import { clipPlaybackLink } from "@/lib/ads/clips"

export const dynamic = "force-dynamic"

// GET: a private one-hour link for playing the clip on the Ads page.
export async function GET(_request: NextRequest, context: { params: Promise<{ clipId: string }> }) {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    const { clipId } = await context.params
    return adsJson(await clipPlaybackLink(owner, clipId))
  } catch (error) {
    return adsErrorResponse(error)
  }
}

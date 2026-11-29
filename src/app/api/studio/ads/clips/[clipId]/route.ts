import type { NextRequest } from "next/server"
import { adsErrorResponse, adsJson, isAdsOwner, requireAdsOwner } from "@/lib/ads/access"
import { removeClip, renameClip } from "@/lib/ads/clips"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ clipId: string }> }

// PATCH { title }: rename a clip.
export async function PATCH(request: NextRequest, context: Context) {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    const { clipId } = await context.params
    return adsJson({ clip: await renameClip(owner, clipId, await request.json().catch(() => null)) })
  } catch (error) {
    return adsErrorResponse(error)
  }
}

// DELETE: remove a clip, its file and its captions copy.
export async function DELETE(_request: NextRequest, context: Context) {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    const { clipId } = await context.params
    await removeClip(owner, clipId)
    return adsJson({ removed: true })
  } catch (error) {
    return adsErrorResponse(error)
  }
}

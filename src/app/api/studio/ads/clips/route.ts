import type { NextRequest } from "next/server"
import { adsErrorResponse, adsJson, isAdsOwner, requireAdsOwner } from "@/lib/ads/access"
import { registerClip } from "@/lib/ads/clips"

export const dynamic = "force-dynamic"
export const maxDuration = 60

// POST { path, fileName, mimeType, sizeBytes, durationSeconds, width, height, poster, frames }:
// files a clip the browser has just uploaded straight to private storage.
export async function POST(request: NextRequest) {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    return adsJson({ clip: await registerClip(owner, await request.json().catch(() => null)) }, 201)
  } catch (error) {
    return adsErrorResponse(error)
  }
}

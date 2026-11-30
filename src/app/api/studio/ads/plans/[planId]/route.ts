import type { NextRequest } from "next/server"
import { adsErrorResponse, adsJson, isAdsOwner, requireAdsOwner } from "@/lib/ads/access"
import { decidePlan, removePlan } from "@/lib/ads/plans"

export const dynamic = "force-dynamic"

type Context = { params: Promise<{ planId: string }> }

// PATCH { status: "APPROVED" | "REJECTED" | "DRAFT" }: the owner's yes or no on one plan.
// An approval is recorded with who and when; it makes no video and publishes nothing.
export async function PATCH(request: NextRequest, context: Context) {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    const { planId } = await context.params
    return adsJson({ plan: await decidePlan(owner, planId, await request.json().catch(() => null)) })
  } catch (error) {
    return adsErrorResponse(error)
  }
}

export async function DELETE(_request: NextRequest, context: Context) {
  const owner = await requireAdsOwner()
  if (!isAdsOwner(owner)) return owner
  try {
    const { planId } = await context.params
    await removePlan(owner, planId)
    return adsJson({ removed: true })
  } catch (error) {
    return adsErrorResponse(error)
  }
}

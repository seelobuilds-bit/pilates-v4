import { NextRequest, NextResponse } from "next/server"
import { processCampaignDeliveryBatch } from "@/lib/campaign-deliveries"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"

export const maxDuration = 60

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const { campaignId } = await params
    const body = await request.json().catch(() => null)
    const result = await processCampaignDeliveryBatch(campaignId, Number(body?.limit || 25))

    return NextResponse.json(
      { ok: !result.shouldRetry, campaignId, ...result },
      { status: result.shouldRetry ? 500 : 200 }
    )
  } catch (error) {
    console.error("Campaign delivery dispatch failed:", error)
    return NextResponse.json({ error: "Campaign delivery dispatch failed" }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from "next/server"
import { processDueCampaignDeliveries } from "@/lib/campaign-deliveries"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"

export const maxDuration = 60

export async function POST(request: NextRequest) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = await request.json().catch(() => null)
    const limit = Math.min(100, Math.max(1, Number(body?.limit || 25)))
    const result = await processDueCampaignDeliveries(limit)

    return NextResponse.json({
      ok: true,
      ranAt: new Date().toISOString(),
      ...result,
    })
  } catch (error) {
    console.error("Campaign delivery worker failed:", error)
    return NextResponse.json({ error: "Campaign delivery worker failed" }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from "next/server"
import {
  CampaignDeliveryError,
  previewCampaignAudience,
} from "@/lib/campaign-deliveries"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
}

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const session = await getSession()

    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return json({ error: "Unauthorized" }, 401)
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const { campaignId } = await params
    const preview = await previewCampaignAudience({ campaignId, studioId })

    return json({ preview })
  } catch (error) {
    if (error instanceof CampaignDeliveryError) {
      return json({ error: error.message }, error.status)
    }

    console.error("Error previewing campaign audience:", error)
    return json({ error: "Internal server error" }, 500)
  }
}

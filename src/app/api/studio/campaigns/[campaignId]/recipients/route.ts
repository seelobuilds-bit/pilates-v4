import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { loadEmailRecipients } from "@/lib/marketing/email-recipients"
import { respondWithEmailRecipients } from "@/lib/marketing/email-recipients-route"

// GET - Who this campaign went to and what they did: ?filter=opened|not_opened|clicked|..., ?variant=A|B,
// ?q= search, ?offset= paging, ?format=csv for a download.
export async function GET(request: NextRequest, { params }: { params: Promise<{ campaignId: string }> }) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const { campaignId } = await params
    const campaign = await db.campaign.findFirst({ where: { id: campaignId, studioId }, select: { id: true, name: true } })
    if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 })

    const rows = await loadEmailRecipients({ studioId, kind: "campaign", id: campaign.id })
    return respondWithEmailRecipients(request, { name: campaign.name, rows })
  } catch (error) {
    console.error("Error loading campaign recipients:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

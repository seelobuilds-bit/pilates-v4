import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { loadEmailSales, resolveEmailSalesWindowDays } from "@/lib/marketing/email-sales"
import { getStudioFeatureValue } from "@/lib/studio-features/store"

// GET - Purchases that followed this campaign (see src/lib/marketing/email-sales.ts for how they are counted).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ campaignId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const { campaignId } = await params
    const campaign = await db.campaign.findFirst({ where: { id: campaignId, studioId }, select: { id: true } })
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 })
    }

    // ?days= only changes what is shown (the card's 7 / 14 / 30 picker); the studio's switch is the default.
    const windowDays = resolveEmailSalesWindowDays(
      request.nextUrl.searchParams.get("days"),
      await getStudioFeatureValue(studioId, "marketing.salesAttributionDays")
    )
    const sales = await loadEmailSales({ studioId, kind: "campaign", id: campaign.id, windowDays })
    return NextResponse.json({ sales })
  } catch (error) {
    console.error("Error loading campaign sales:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

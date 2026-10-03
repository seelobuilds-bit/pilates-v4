import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { loadEmailRecipients } from "@/lib/marketing/email-recipients"
import { respondWithEmailRecipients } from "@/lib/marketing/email-recipients-route"

// GET - Who this automation emailed and what they did: ?filter=opened|not_opened|clicked|..., ?variant=A|B,
// ?q= search, ?offset= paging, ?format=csv for a download.
export async function GET(request: NextRequest, { params }: { params: Promise<{ automationId: string }> }) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const studioId = session.user.studioId
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse

    const { automationId } = await params
    const automation = await db.automation.findFirst({ where: { id: automationId, studioId }, select: { id: true, name: true } })
    if (!automation) return NextResponse.json({ error: "Automation not found" }, { status: 404 })

    const rows = await loadEmailRecipients({ studioId, kind: "automation", id: automation.id })
    return respondWithEmailRecipients(request, { name: automation.name, rows })
  } catch (error) {
    console.error("Error loading automation recipients:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

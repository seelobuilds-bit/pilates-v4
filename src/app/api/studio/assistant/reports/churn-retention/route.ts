import { NextRequest, NextResponse } from "next/server"
import { ASSISTANT_NO_STORE, isAssistantOwner, requireAssistantOwner } from "@/lib/assistant/access"
import { isAssistantPeriodDays, loadStudioReportForAssistant } from "@/lib/assistant/figures"
import { buildChurnRetentionPdf, loadReportBrand } from "@/lib/assistant/report-pdf"

export const dynamic = "force-dynamic"
export const maxDuration = 120

// GET: the churn and retention report as a PDF in the studio's own look, built on request from
// the same figures as Reports. Owner only, the owner's own studio only. Nothing is stored.
export async function GET(request: NextRequest) {
  const owner = await requireAssistantOwner()
  if (!isAssistantOwner(owner)) return owner

  const days = Number(request.nextUrl.searchParams.get("days") || "30")
  if (!isAssistantPeriodDays(days)) {
    return NextResponse.json({ error: "Choose a number of days from 1 to 365." }, { status: 400, headers: ASSISTANT_NO_STORE })
  }

  try {
    const [brand, report] = await Promise.all([loadReportBrand(owner.studioId), loadStudioReportForAssistant(owner.studioId, days)])
    if (!brand) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    if (report.partial) {
      return NextResponse.json({ error: "The figures couldn't all be loaded just now. Please try again in a minute." }, { status: 503, headers: ASSISTANT_NO_STORE })
    }
    const pdf = await buildChurnRetentionPdf({ brand, payload: report.payload, days, timeZone: report.timeZone })
    console.info("[assistant] report made", { studioId: owner.studioId, userId: owner.userId, report: "churn_retention", days })
    return new Response(Buffer.from(pdf), {
      headers: {
        ...ASSISTANT_NO_STORE,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="churn-and-retention-last-${days}-days.pdf"`,
      },
    })
  } catch (error) {
    console.error("[assistant] report failed", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
    return NextResponse.json({ error: "The report couldn't be made just now. Please try again." }, { status: 500, headers: ASSISTANT_NO_STORE })
  }
}

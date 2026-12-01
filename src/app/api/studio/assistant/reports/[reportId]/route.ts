import { NextRequest, NextResponse } from "next/server"
import { ASSISTANT_NO_STORE, isAssistantOwner, requireAssistantOwner } from "@/lib/assistant/access"
import { loadAssistantReport } from "@/lib/assistant/log"
import { buildCustomReportPdf, loadReportBrand } from "@/lib/assistant/report-pdf"
import { ReportSpecSchema } from "@/lib/assistant/report-spec"
import { resolveStudioReportTimeZone } from "@/lib/reporting/studio-report-timezone"

export const dynamic = "force-dynamic"
export const maxDuration = 60

// GET: a report Breeze wrote, as a PDF in the studio's own look. Drawn from the saved outline on
// request; no file is stored. Owner only, and only a report that belongs to the owner's studio.
export async function GET(_request: NextRequest, context: { params: Promise<{ reportId: string }> }) {
  const owner = await requireAssistantOwner()
  if (!isAssistantOwner(owner)) return owner
  const { reportId } = await context.params
  if (!/^[a-z0-9]{10,40}$/.test(reportId)) return NextResponse.json({ error: "Not found" }, { status: 404, headers: ASSISTANT_NO_STORE })

  try {
    const [report, brand, timeZone] = await Promise.all([
      loadAssistantReport(owner.studioId, reportId),
      loadReportBrand(owner.studioId),
      resolveStudioReportTimeZone(owner.studioId, new URLSearchParams()),
    ])
    const spec = report ? ReportSpecSchema.safeParse(report.spec) : null
    if (!report || !brand || !spec?.success) return NextResponse.json({ error: "Not found" }, { status: 404, headers: ASSISTANT_NO_STORE })
    const pdf = await buildCustomReportPdf({ brand, spec: spec.data, timeZone })
    const fileName = spec.data.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "report"
    return new Response(Buffer.from(pdf), {
      headers: { ...ASSISTANT_NO_STORE, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}.pdf"` },
    })
  } catch (error) {
    console.error("[assistant] report failed", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
    return NextResponse.json({ error: "The report couldn't be made just now. Please try again." }, { status: 500, headers: ASSISTANT_NO_STORE })
  }
}

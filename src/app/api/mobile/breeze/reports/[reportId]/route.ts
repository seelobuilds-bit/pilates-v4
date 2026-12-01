import { NextRequest } from "next/server"
import { GET as webReport } from "@/app/api/studio/assistant/reports/[reportId]/route"
import { asMobileBreezeOwner } from "@/lib/mobile-breeze"

export const dynamic = "force-dynamic"
export const maxDuration = 120

// GET: a report Breeze made, as a PDF for the app's viewer.
export async function GET(request: NextRequest, context: { params: Promise<{ reportId: string }> }) {
  return asMobileBreezeOwner(request, () => webReport(request, context))
}

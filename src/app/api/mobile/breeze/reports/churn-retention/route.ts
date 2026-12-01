import { NextRequest } from "next/server"
import { GET as webChurnReport } from "@/app/api/studio/assistant/reports/churn-retention/route"
import { asMobileBreezeOwner } from "@/lib/mobile-breeze"

export const dynamic = "force-dynamic"
export const maxDuration = 120

// GET ?days=N: the churn and retention report, as a PDF for the app's viewer.
export async function GET(request: NextRequest) {
  return asMobileBreezeOwner(request, () => webChurnReport(request))
}

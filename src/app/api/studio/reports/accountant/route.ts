import { NextRequest, NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { respondWithAccountantExport } from "@/lib/reporting/accountant-export-loader"
import { getSession } from "@/lib/session"

export const dynamic = "force-dynamic"

// Sales reports for the studio's accountant, &format=json|csv|print and optional &business=<key>:
// monthly ?month=YYYY-MM, yearly ?period=year&from=YYYY-MM (12 months from that month).
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId
  const disabledResponse = await requireStudioFeatureGate(studioId, "reportsEnabled", "Reports")
  if (disabledResponse) return disabledResponse

  try {
    return await respondWithAccountantExport(studioId, request.nextUrl.searchParams)
  } catch (error) {
    console.error("Failed to build accountant export:", error)
    return NextResponse.json({ error: "Could not build the export. Please try again." }, { status: 500 })
  }
}

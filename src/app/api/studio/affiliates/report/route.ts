import { NextRequest, NextResponse } from "next/server"
import { loadAffiliateReport } from "@/lib/affiliate-reports"
import { affiliateLinksCsv, affiliatesCsv } from "@/lib/affiliate-reports-logic"
import { csvDownload, loadOwnerReportContext } from "@/lib/owner-report-studio"
import { getSession } from "@/lib/session"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

const NO_STORE = { "Cache-Control": "private, no-store" }

// Vault > Affiliates: each teacher's affiliate links (online courses and store links) with what
// they brought in for the period. Owner only, this studio only, read-only.
// ?days=30|90|365 or ?startDate&endDate; ?download=affiliates|links returns a CSV file.
export async function GET(request: NextRequest) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId
  try {
    const modules = await getStudioModuleAccess(studioId)
    const vaultIncluded = modules.vaultEnabled !== false
    const storeIncluded = modules.storeEnabled !== false
    if (!vaultIncluded && !storeIncluded) return NextResponse.json({ error: "Affiliates are not available" }, { status: 404 })

    const context = await loadOwnerReportContext(studioId, request.nextUrl.searchParams)
    if ("response" in context) return context.response
    const download = request.nextUrl.searchParams.get("download")
    if (download && download !== "affiliates" && download !== "links") {
      return NextResponse.json({ error: "Unknown download" }, { status: 400 })
    }

    const report = await loadAffiliateReport({ studioId, range: context.range, studioCurrency: context.currency, vaultIncluded, storeIncluded })
    const period = `${context.range.firstDay}-to-${context.range.lastDay}`
    if (download === "affiliates") return csvDownload(affiliatesCsv(report), `affiliates-${period}.csv`)
    if (download === "links") return csvDownload(affiliateLinksCsv(report, { timeZone: context.timeZone }), `affiliate-links-${period}.csv`)
    return NextResponse.json(
      { ...report, period: { firstDay: context.range.firstDay, lastDay: context.range.lastDay, days: context.range.days }, timeZone: context.timeZone },
      { headers: NO_STORE }
    )
  } catch (error) {
    console.error("Failed to load the affiliate report:", error)
    return NextResponse.json({ error: "The report could not be loaded. Please try again." }, { status: 500 })
  }
}

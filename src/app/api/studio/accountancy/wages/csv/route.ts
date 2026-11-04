import { NextRequest, NextResponse } from "next/server"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { isMonthKey } from "@/lib/accountancy/wages"
import { wagesError } from "@/lib/accountancy/wages-api"
import { loadWagesCsv } from "@/lib/accountancy/wages-costs"

export const dynamic = "force-dynamic"

// The wages spreadsheet: ?month=YYYY-MM, or ?from=YYYY-MM&to=YYYY-MM (up to 36 months).
export async function GET(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const params = request.nextUrl.searchParams
  const fromMonth = params.get("from") ?? params.get("month")
  const toMonth = params.get("to") ?? params.get("month")
  if (!isMonthKey(fromMonth) || !isMonthKey(toMonth) || toMonth < fromMonth) return wagesError("Pick a month.")

  try {
    const { csv } = await loadWagesCsv(owner.studioId, { fromMonth, toMonth })
    const name = fromMonth === toMonth ? `wages-${fromMonth}.csv` : `wages-${fromMonth}-to-${toMonth}.csv`
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    console.error("Failed to build wages spreadsheet:", error)
    return wagesError("Could not build the spreadsheet. Please try again.", 500)
  }
}

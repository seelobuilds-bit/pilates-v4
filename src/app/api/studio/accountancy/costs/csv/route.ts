import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { buildCostsCsv, costsCsvFileName } from "@/lib/accountancy/costs-csv"
import { loadCostLinesForMonth, loadCostsContext } from "@/lib/accountancy/costs-store"
import { isAccountantMonth } from "@/lib/reporting/accountant-export"

export const dynamic = "force-dynamic"

// GET ?month=YYYY-MM: the month's costs as a spreadsheet file.
export async function GET(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const month = request.nextUrl.searchParams.get("month")
  if (!isAccountantMonth(month)) return NextResponse.json({ error: "Pick a month." }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
  const [context, lines] = await Promise.all([loadCostsContext(owner.studioId), loadCostLinesForMonth(owner.studioId, month)])
  return new NextResponse(buildCostsCsv({ lines, businesses: context.businesses }), {
    headers: {
      ...ACCOUNTANCY_NO_STORE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${costsCsvFileName(context.studioName, month)}"`,
    },
  })
}

import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { loadCostsContext, loadUpcomingCosts } from "@/lib/accountancy/costs-store"
import { loadAccountancySummary } from "@/lib/accountancy/month-summary"
import { monthsBetween } from "@/lib/accountancy/summary-logic"

export const dynamic = "force-dynamic"

// GET ?from=YYYY-MM&to=YYYY-MM: income, costs, profit and VAT per business per month (at most
// 24 months, never past this month), plus the regular costs due in the next 30 days.
export async function GET(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const now = new Date()
    const context = await loadCostsContext(owner.studioId, now)
    const params = request.nextUrl.searchParams
    const requestedTo = params.get("to") ?? context.currentMonth
    const to = requestedTo > context.currentMonth ? context.currentMonth : requestedTo
    const from = params.get("from") ?? to
    const months = monthsBetween(from, to, 25)
    if (months.length === 0 || months[months.length - 1] !== to) {
      return NextResponse.json({ error: "Pick up to two years of months, oldest first." }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
    }
    const [summary, upcoming] = await Promise.all([
      loadAccountancySummary(owner.studioId, { fromMonth: from, toMonth: to }, { now }),
      loadUpcomingCosts(owner.studioId, context.today, 30),
    ])
    return NextResponse.json(
      { ...summary, currentMonth: context.currentMonth, today: context.today, timeZone: context.timeZone, upcoming },
      { headers: ACCOUNTANCY_NO_STORE }
    )
  } catch (error) {
    console.error("Accountancy summary failed", error)
    return NextResponse.json({ error: "Could not work out the figures. Please try again." }, { status: 500, headers: ACCOUNTANCY_NO_STORE })
  }
}

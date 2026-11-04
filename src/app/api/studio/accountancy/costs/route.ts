import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { loadCostsMonth, loadUpcomingCosts } from "@/lib/accountancy/costs-store"

export const dynamic = "force-dynamic"

// GET ?month=YYYY-MM: regular costs, the month's paid costs, the regular-cost payments due in it,
// and the regular costs due in the next 30 days that aren't marked as paid yet.
export async function GET(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const view = await loadCostsMonth(owner.studioId, request.nextUrl.searchParams.get("month"))
    const upcoming = await loadUpcomingCosts(owner.studioId, view.today, 30)
    return NextResponse.json({ ...view, upcoming }, { headers: ACCOUNTANCY_NO_STORE })
  } catch (error) {
    console.error("Accountancy costs failed", error)
    return NextResponse.json({ error: "Could not load your costs. Please try again." }, { status: 500, headers: ACCOUNTANCY_NO_STORE })
  }
}

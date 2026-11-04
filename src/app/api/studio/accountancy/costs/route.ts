import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { loadCostsMonth } from "@/lib/accountancy/costs-store"

export const dynamic = "force-dynamic"

// GET ?month=YYYY-MM: regular costs, the month's paid costs and the regular-cost payments due in it.
export async function GET(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const view = await loadCostsMonth(owner.studioId, request.nextUrl.searchParams.get("month"))
    return NextResponse.json(view, { headers: ACCOUNTANCY_NO_STORE })
  } catch (error) {
    console.error("Accountancy costs failed", error)
    return NextResponse.json({ error: "Could not load your costs. Please try again." }, { status: 500, headers: ACCOUNTANCY_NO_STORE })
  }
}

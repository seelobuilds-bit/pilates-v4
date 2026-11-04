import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { parseRegularCostInput } from "@/lib/accountancy/costs-input"
import { loadCostsContext } from "@/lib/accountancy/costs-store"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

// POST: add a regular cost (rent, rates, a direct debit or standing order).
export async function POST(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const body = await request.json().catch(() => null)
  const context = await loadCostsContext(owner.studioId)
  const parsed = parseRegularCostInput(body, context)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
  const cost = await db.accountingRecurringCost.create({
    data: { ...parsed.data, isActive: true, studioId: owner.studioId, createdById: owner.userId },
    select: { id: true },
  })
  return NextResponse.json({ id: cost.id }, { status: 201, headers: ACCOUNTANCY_NO_STORE })
}

import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { parseExpenseInput } from "@/lib/accountancy/costs-input"
import { checkRegularCostLink, loadCostsContext } from "@/lib/accountancy/costs-store"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

// POST: record a cost that has been paid.
export async function POST(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const parsed = parseExpenseInput(body, await loadCostsContext(owner.studioId))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
  const link = await checkRegularCostLink(owner.studioId, body?.recurringCostId, parsed.data.currency)
  if (!link.ok) return NextResponse.json({ error: link.error }, { status: 400, headers: ACCOUNTANCY_NO_STORE })
  const expense = await db.accountingExpense.create({
    data: { ...parsed.data, recurringCostId: link.id, studioId: owner.studioId, createdById: owner.userId },
    select: { id: true },
  })
  return NextResponse.json({ id: expense.id }, { status: 201, headers: ACCOUNTANCY_NO_STORE })
}

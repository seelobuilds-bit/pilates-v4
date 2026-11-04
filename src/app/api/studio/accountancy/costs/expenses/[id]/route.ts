import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { parseExpenseInput } from "@/lib/accountancy/costs-input"
import { checkRegularCostLink, loadCostsContext } from "@/lib/accountancy/costs-store"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status, headers: ACCOUNTANCY_NO_STORE })

// PATCH: change a paid cost. Its receipt stays attached.
export async function PATCH(request: NextRequest, { params }: Params) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { id } = await params
  const existing = await db.accountingExpense.findFirst({ where: { id, studioId: owner.studioId }, select: { id: true, recurringCostId: true } })
  if (!existing) return error("That cost wasn't found.", 404)
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const parsed = parseExpenseInput(body, await loadCostsContext(owner.studioId))
  if (!parsed.ok) return error(parsed.error)
  const link = await checkRegularCostLink(
    owner.studioId,
    body && "recurringCostId" in body ? body.recurringCostId : existing.recurringCostId,
    parsed.data.currency
  )
  if (!link.ok) return error(link.error)
  await db.accountingExpense.update({ where: { id }, data: { ...parsed.data, recurringCostId: link.id } })
  return NextResponse.json({ ok: true }, { headers: ACCOUNTANCY_NO_STORE })
}

// DELETE: remove a paid cost. A receipt attached to it stays in Receipts.
export async function DELETE(_request: NextRequest, { params }: Params) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { id } = await params
  const existing = await db.accountingExpense.findFirst({ where: { id, studioId: owner.studioId }, select: { id: true } })
  if (!existing) return error("That cost wasn't found.", 404)
  await db.accountingExpense.delete({ where: { id } })
  return NextResponse.json({ ok: true }, { headers: ACCOUNTANCY_NO_STORE })
}

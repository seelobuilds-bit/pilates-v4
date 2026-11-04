import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { isoDay } from "@/lib/accountancy/costs"
import { parseRegularCostInput } from "@/lib/accountancy/costs-input"
import { loadCostsContext } from "@/lib/accountancy/costs-store"
import { parseDateOnly } from "@/lib/accountancy/money"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status, headers: ACCOUNTANCY_NO_STORE })

// PATCH: change a regular cost, or { action: "stop", endDate } / { action: "restart" }.
export async function PATCH(request: NextRequest, { params }: Params) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { id } = await params
  const existing = await db.accountingRecurringCost.findFirst({ where: { id, studioId: owner.studioId } })
  if (!existing) return error("That regular cost wasn't found.", 404)
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null

  if (body?.action === "stop") {
    // Stopping keeps every payment up to the last one, so past months don't change.
    const endDate = parseDateOnly(body.endDate)
    if (!endDate) return error("Enter the date of the last payment.")
    if (endDate < existing.startDate) return error("The last payment can't be before the first one. Delete the cost instead if it never started.")
    await db.accountingRecurringCost.update({ where: { id }, data: { endDate, isActive: false } })
    return NextResponse.json({ ok: true }, { headers: ACCOUNTANCY_NO_STORE })
  }
  if (body?.action === "restart") {
    // Starting again only undoes a stop that hasn't happened yet. After the last payment has gone,
    // clearing the end date would bring back every month in between as unpaid rent.
    const { today } = await loadCostsContext(owner.studioId)
    if (existing.endDate && isoDay(existing.endDate) < today) {
      const stopped = existing.endDate.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
      return error(`This cost stopped on ${stopped}. If it has started again, add it as a new regular cost.`)
    }
    await db.accountingRecurringCost.update({ where: { id }, data: { endDate: null, isActive: true } })
    return NextResponse.json({ ok: true }, { headers: ACCOUNTANCY_NO_STORE })
  }

  const parsed = parseRegularCostInput(body, await loadCostsContext(owner.studioId))
  if (!parsed.ok) return error(parsed.error)
  if (parsed.data.currency !== existing.currency) {
    const linked = await db.accountingExpense.count({ where: { recurringCostId: id } })
    if (linked > 0) return error("This cost already has payments for one business, so it can't move to another. Stop it and add a new one.")
  }
  await db.accountingRecurringCost.update({
    where: { id },
    data: { ...parsed.data, isActive: parsed.data.endDate ? existing.isActive : true },
  })
  return NextResponse.json({ ok: true }, { headers: ACCOUNTANCY_NO_STORE })
}

// DELETE: only for a regular cost with no payments recorded against it; otherwise stop it.
export async function DELETE(_request: NextRequest, { params }: Params) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { id } = await params
  const existing = await db.accountingRecurringCost.findFirst({ where: { id, studioId: owner.studioId }, select: { id: true } })
  if (!existing) return error("That regular cost wasn't found.", 404)
  const linked = await db.accountingExpense.count({ where: { recurringCostId: id } })
  if (linked > 0) return error("This regular cost has payments recorded, so it can't be deleted. Stop it instead.", 409)
  await db.accountingRecurringCost.delete({ where: { id } })
  return NextResponse.json({ ok: true }, { headers: ACCOUNTANCY_NO_STORE })
}

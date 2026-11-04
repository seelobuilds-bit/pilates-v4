import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { addDays, findCoveringExpense, isoDay, regularCostDates } from "@/lib/accountancy/costs"
import { parseDateOnly, parseMoneyInput } from "@/lib/accountancy/money"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ id: string }> }

const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status, headers: ACCOUNTANCY_NO_STORE })

// POST { dueDate, date?, amount, vatAmount? }: "Mark as paid / change amount" on one payment of a
// regular cost. Records a paid cost linked to it, so that payment stops counting by itself.
export async function POST(request: NextRequest, { params }: Params) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { id } = await params
  const cost = await db.accountingRecurringCost.findFirst({ where: { id, studioId: owner.studioId } })
  if (!cost) return error("That regular cost wasn't found.", 404)
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>

  const dueDate = parseDateOnly(body.dueDate)
  if (!dueDate) return error("Pick the payment to mark as paid.")
  const due = isoDay(dueDate)
  if (!regularCostDates(cost, due, due).includes(due)) return error("This regular cost isn't due on that date.")
  const paidOn = body.date ? parseDateOnly(body.date) : dueDate
  if (!paidOn) return error("Enter the date it was paid.")
  const amountMinor = body.amount === undefined || body.amount === "" ? cost.amountMinor : parseMoneyInput(body.amount, cost.currency)
  if (amountMinor === null || amountMinor <= 0) return error("Enter the amount paid, like 850.00.")
  let vatMinor: number | null = null
  if (body.vatAmount !== undefined && body.vatAmount !== null && body.vatAmount !== "") {
    vatMinor = parseMoneyInput(body.vatAmount, cost.currency)
    if (vatMinor === null || vatMinor < 0 || vatMinor > amountMinor) return error("The VAT amount must be between zero and the amount paid.")
  }

  const nearby = await db.accountingExpense.findMany({
    where: { studioId: owner.studioId, recurringCostId: id, date: { gte: new Date(`${addDays(due, -40)}T00:00:00Z`), lte: new Date(`${addDays(due, 40)}T00:00:00Z`) } },
    select: { id: true, date: true, amountMinor: true, vatMinor: true, vatRatePercent: true, currency: true, category: true, recurringCostId: true },
  })
  if (findCoveringExpense(cost, due, nearby)) return error("This payment is already marked as paid.", 409)
  // The paid date has to land where it covers this payment, or the cost would count twice.
  const draft = { id: "new", date: paidOn, amountMinor, vatMinor, vatRatePercent: cost.vatRatePercent, currency: cost.currency, category: cost.category, recurringCostId: id }
  if (findCoveringExpense(cost, due, [draft])?.id !== "new") {
    return error(
      ["WEEKLY", "FORTNIGHTLY", "FOUR_WEEKLY"].includes(cost.frequency)
        ? "The date paid must be within 3 days of the date it was due."
        : "The date paid must be in the same month it was due."
    )
  }

  const expense = await db.accountingExpense.create({
    data: {
      date: paidOn,
      supplier: cost.payee || cost.name,
      description: cost.name,
      category: cost.category,
      method: cost.method,
      amountMinor,
      vatMinor,
      vatRatePercent: cost.vatRatePercent,
      currency: cost.currency,
      studioId: owner.studioId,
      locationId: cost.locationId,
      recurringCostId: cost.id,
      createdById: owner.userId,
    },
    select: { id: true },
  })
  return NextResponse.json({ id: expense.id }, { status: 201, headers: ACCOUNTANCY_NO_STORE })
}

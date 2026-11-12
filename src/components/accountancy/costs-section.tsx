"use client"

import { type ReactNode, useRef, useState } from "react"
import { CalendarClock, Download, Plus, Repeat } from "lucide-react"
import { FREQUENCY_LABELS } from "@/lib/accountancy/money"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { type DuePayment, ExpenseDialog, MarkPaidDialog, StopCostDialog } from "./costs/cost-dialogs"
import { RegularCostDialog } from "./costs/regular-cost-dialog"
import {
  COSTS_API,
  Choice,
  type CostsData,
  EmptyNote,
  ErrorNote,
  type ExpenseRow,
  Loading,
  type RegularCostRow,
  businessName,
  money,
  sendJson,
  shortDate,
  useJson,
} from "./costs/shared"
import { useConfirm } from "./confirm-dialog"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Costs. Regular costs (rent, rates, direct debits, standing orders) that
// count by themselves every time they're due, and one-off costs the owner has paid.

type DialogState =
  | { kind: "regular"; cost: RegularCostRow | null }
  | { kind: "expense"; expense: ExpenseRow | null }
  | { kind: "paid"; payment: DuePayment }
  | { kind: "stop"; cost: RegularCostRow }
  | null

function Section({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="font-semibold text-gray-900">{title}</h3>
            {hint ? <p className="text-xs text-gray-500">{hint}</p> : null}
          </div>
          {action}
        </div>
        {children}
      </CardContent>
    </Card>
  )
}

function Row({ children }: { children: ReactNode }) {
  return <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">{children}</li>
}

export function CostsSection({ businesses }: AccountancySectionProps) {
  const { confirm, confirmDialog } = useConfirm()
  // The delete being sent right now, so a second press on the same row is ignored until it is done.
  const removing = useRef<string | null>(null)
  const [month, setMonth] = useState<string | null>(null)
  const { data, error, loading, reload } = useJson<CostsData>(month ? `${COSTS_API}?month=${month}` : COSTS_API)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const many = businesses.length > 1

  if (businesses.length === 0) {
    return <EmptyNote>Your studio isn&apos;t taking payments yet, so there&apos;s no business to put costs against. Connect a payment account first.</EmptyNote>
  }
  if (!data) return error ? <ErrorNote message={error} /> : <Loading text="Loading your costs..." />

  const close = (open: boolean) => {
    if (!open) setDialog(null)
  }
  const saved = () => {
    setActionError(null)
    reload()
  }
  const remove = async (url: string, question: string, confirmLabel = "Delete") => {
    if (removing.current === url) return
    if (!(await confirm(question, confirmLabel))) return
    removing.current = url
    setActionError(null)
    try {
      const problem = await sendJson(url, "DELETE")
      if (problem) setActionError(problem)
      else reload()
    } finally {
      removing.current = null
    }
  }
  const restart = async (cost: RegularCostRow) => {
    setActionError(null)
    const problem = await sendJson(`${COSTS_API}/regular/${cost.id}`, "PATCH", { action: "restart" })
    if (problem) setActionError(problem)
    else reload()
  }

  const isCurrent = data.month === data.currentMonth
  const isFuture = data.month > data.currentMonth
  const costById = new Map(data.regularCosts.map((cost) => [cost.id, cost]))
  const vatCountry = (currency: string) => businesses.find((business) => business.currency === currency)?.vatCountry ?? null
  const due = (row: { costId: string; name: string; date: string; currency: string; amountMinor: number }): DuePayment => ({
    ...row,
    frequency: costById.get(row.costId)?.frequency ?? "MONTHLY",
  })
  const nameLine = (text: string, currency: string) => (many ? `${text} · ${businessName(businesses, currency)}` : text)

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="w-full sm:w-56">
          <Choice label="Month" value={data.month} onChange={setMonth} options={data.months} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="bg-violet-600 hover:bg-violet-700" onClick={() => setDialog({ kind: "expense", expense: null })}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add a paid cost
          </Button>
          <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "regular", cost: null })}>
            <Repeat className="mr-1.5 h-4 w-4" />
            Add a regular cost
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`${COSTS_API}/csv?month=${data.month}`}>
              <Download className="mr-1.5 h-4 w-4" />
              Download
            </a>
          </Button>
        </div>
      </div>

      <ErrorNote message={actionError} />
      {loading ? <p className="text-xs text-gray-400">Updating...</p> : null}

      <div className={`grid gap-4 ${many ? "md:grid-cols-2" : ""}`}>
        {businesses.map((business) => {
          const totals = data.totals.find((row) => row.currency === business.currency)
          return (
            <Card key={business.key} className="border-0 shadow-sm">
              <CardContent className="space-y-1 p-4 sm:p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                  {many ? `${business.name} · ` : ""}
                  {isCurrent ? `${data.monthLabel} so far` : data.monthLabel}
                </p>
                <p className="text-2xl font-bold text-gray-900">{money(totals?.grossMinor ?? 0, business.currency)}</p>
                <p className="text-xs text-gray-500">
                  {business.vatCountry ? `VAT inside: ${money(totals?.vatMinor ?? 0, business.currency)}` : "Costs paid"}
                  {totals?.dueLaterMinor ? ` · Still to come: ${money(totals.dueLaterMinor, business.currency)}` : ""}
                </p>
              </CardContent>
            </Card>
          )
        })}
      </div>

      <Section title="Coming up" hint="Regular costs due in the next 30 days that aren't marked as paid yet.">
        {data.upcoming.length === 0 ? (
          <EmptyNote>Nothing due in the next 30 days.</EmptyNote>
        ) : (
          <ul className="divide-y divide-gray-100">
            {data.upcoming.map((row) => (
              <Row key={`${row.costId}-${row.date}`}>
                <div className="flex items-center gap-3">
                  <CalendarClock className="h-4 w-4 shrink-0 text-violet-500" />
                  <div>
                    <p className="text-sm font-medium text-gray-900">{row.name}</p>
                    <p className="text-xs text-gray-500">{nameLine(shortDate(row.date), row.currency)}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <span className="text-sm font-semibold text-gray-900">{money(row.amountMinor, row.currency)}</span>
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "paid", payment: due(row) })}>
                    Mark as paid
                  </Button>
                </div>
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title={`Regular costs in ${data.monthLabel}`}
        hint="These count by themselves on the day they're due. Mark one as paid if the amount was different, or to keep a record."
      >
        {data.occurrences.length === 0 ? (
          <EmptyNote>No regular costs fall due in {data.monthLabel}.</EmptyNote>
        ) : (
          <ul className="divide-y divide-gray-100">
            {data.occurrences.map((row) => (
              <Row key={`${row.costId}-${row.date}`}>
                <div>
                  <p className="text-sm font-medium text-gray-900">{row.name}</p>
                  <p className="text-xs text-gray-500">{nameLine(`Due ${shortDate(row.date)}`, row.currency)}</p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  {row.coveredByExpenseId ? (
                    <Badge variant="success">Paid</Badge>
                  ) : row.dueLater ? (
                    <Badge variant="outline">Coming up</Badge>
                  ) : (
                    <Badge variant="secondary">Counted</Badge>
                  )}
                  <span className="text-sm font-semibold text-gray-900">{money(row.amountMinor, row.currency)}</span>
                  {row.coveredByExpenseId ? null : (
                    <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "paid", payment: due(row) })}>
                      Mark as paid
                    </Button>
                  )}
                </div>
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section title={`Paid costs in ${data.monthLabel}`} hint="One-off costs, and regular costs you marked as paid.">
        {data.expenses.length === 0 ? (
          <EmptyNote>
            {isFuture ? "Nothing paid for this month yet." : "Nothing added for this month yet. Use “Add a paid cost” when you pay for something, like cleaning supplies or a repair."}
          </EmptyNote>
        ) : (
          <ul className="divide-y divide-gray-100">
            {data.expenses.map((expense) => (
              <Row key={expense.id}>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-gray-900">
                    {expense.supplier}
                    {expense.description && expense.description !== expense.supplier ? <span className="font-normal text-gray-500"> · {expense.description}</span> : null}
                  </p>
                  <p className="text-xs text-gray-500">
                    {nameLine(shortDate(expense.date), expense.currency)}
                    {expense.recurringCostName ? ` · ${expense.recurringCostName}` : ""}
                    {expense.receiptFileName ? " · Receipt attached" : ""}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <div className="text-right">
                    <p className="text-sm font-semibold text-gray-900">{money(expense.amountMinor, expense.currency)}</p>
                    {expense.vatMinor ? <p className="text-xs text-gray-500">VAT {money(expense.vatMinor, expense.currency)}</p> : null}
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "expense", expense })}>
                      Change
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 hover:text-red-700"
                      onClick={() =>
                        void remove(
                          `${COSTS_API}/expenses/${expense.id}`,
                          expense.recurringCostId
                            ? "Remove this payment? The regular cost will count at its usual amount again."
                            : "Remove this cost?",
                          "Remove"
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Your regular costs"
        hint="Add rent, rates, direct debits and standing orders once. They count every time they're due."
        action={
          <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "regular", cost: null })}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add
          </Button>
        }
      >
        {data.regularCosts.length === 0 ? (
          <EmptyNote>No regular costs yet. Add your rent, rates and any direct debits, and they&apos;ll count every month by themselves.</EmptyNote>
        ) : (
          <ul className="divide-y divide-gray-100">
            {data.regularCosts.map((cost) => {
              const ended = cost.endDate !== null && cost.endDate < data.today
              const status = ended
                ? `Stopped · last payment ${shortDate(cost.endDate!, true)}`
                : cost.nextDate
                  ? `Next ${shortDate(cost.nextDate, true)}${cost.endDate ? ` · last one ${shortDate(cost.endDate, true)}` : ""}`
                  : "No more payments"
              return (
                <Row key={cost.id}>
                  <div className={ended ? "opacity-60" : undefined}>
                    <p className="text-sm font-medium text-gray-900">
                      {cost.name}
                      {cost.payee ? <span className="font-normal text-gray-500"> · {cost.payee}</span> : null}
                    </p>
                    <p className="text-xs text-gray-500">
                      {money(cost.amountMinor, cost.currency)} {(FREQUENCY_LABELS as Record<string, string>)[cost.frequency]?.toLowerCase() ?? ""}
                      {many ? ` · ${businessName(businesses, cost.currency)}` : ""}
                    </p>
                    <p className="text-xs text-gray-500">{status}</p>
                  </div>
                  <div className="flex flex-wrap gap-1 sm:justify-end">
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "regular", cost })}>
                      Change
                    </Button>
                    {ended ? null : cost.endDate ? (
                      <Button size="sm" variant="ghost" onClick={() => void restart(cost)}>
                        Keep going
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "stop", cost })}>
                        Stop
                      </Button>
                    )}
                    {cost.expenseCount === 0 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600 hover:text-red-700"
                        onClick={() => void remove(`${COSTS_API}/regular/${cost.id}`, `Delete ${cost.name}? It will disappear from every month, past ones too.`)}
                      >
                        Delete
                      </Button>
                    ) : null}
                  </div>
                </Row>
              )
            })}
          </ul>
        )}
      </Section>

      {dialog?.kind === "regular" ? (
        <RegularCostDialog
          open
          onOpenChange={close}
          cost={dialog.cost}
          businesses={businesses}
          locations={data.locations}
          today={data.today}
          onSaved={saved}
        />
      ) : null}
      {dialog?.kind === "expense" ? (
        <ExpenseDialog
          open
          onOpenChange={close}
          expense={dialog.expense}
          businesses={businesses}
          locations={data.locations}
          regularCosts={data.regularCosts}
          defaultDate={isCurrent ? data.today : `${data.month}-01`}
          onSaved={saved}
        />
      ) : null}
      {dialog?.kind === "paid" ? (
        <MarkPaidDialog open onOpenChange={close} payment={dialog.payment} hasVat={vatCountry(dialog.payment.currency) !== null} onSaved={saved} />
      ) : null}
      {dialog?.kind === "stop" ? <StopCostDialog open onOpenChange={close} cost={dialog.cost} today={data.today} onSaved={saved} /> : null}
      {confirmDialog}
    </div>
  )
}

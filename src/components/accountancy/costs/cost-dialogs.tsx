"use client"

import { type ReactNode, useState } from "react"
import { Loader2 } from "lucide-react"
import type { AccountingBusiness, BusinessLocation } from "@/lib/accountancy/businesses"
import { locationsForBusiness } from "@/lib/accountancy/costs-input"
import { COST_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/accountancy/money"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  COSTS_API,
  Choice,
  ErrorNote,
  type ExpenseRow,
  Field,
  NONE,
  type RegularCostRow,
  labelsToOptions,
  money,
  moneyInput,
  sendJson,
  shortDate,
  vatChoices,
  WAGES_HINT,
} from "./shared"

// The small forms on the Costs tab: a paid cost, "Mark as paid" for one regular payment, and
// stopping a regular cost. The parent mounts each fresh when it opens.

function SaveFooter({ saving, onCancel, onSave, label = "Save" }: { saving: boolean; onCancel: () => void; onSave: () => void; label?: string }) {
  return (
    <DialogFooter className="gap-2">
      <Button variant="outline" onClick={onCancel} disabled={saving}>
        Cancel
      </Button>
      <Button onClick={onSave} disabled={saving} className="bg-violet-600 hover:bg-violet-700">
        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {label}
      </Button>
    </DialogFooter>
  )
}

function Shell({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

// ----------------------------------------------------------------------------- Paid cost

type ExpenseForm = {
  date: string
  supplier: string
  description: string
  currency: string
  locationId: string
  category: string
  method: string
  amount: string
  vatRatePercent: string
  vatAmount: string
  recurringCostId: string
  notes: string
}

export function ExpenseDialog({
  open,
  onOpenChange,
  expense,
  businesses,
  locations,
  regularCosts,
  defaultDate,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  expense: ExpenseRow | null
  businesses: AccountingBusiness[]
  locations: BusinessLocation[]
  regularCosts: RegularCostRow[]
  defaultDate: string
  onSaved: () => void
}) {
  const [form, setForm] = useState<ExpenseForm>(() =>
    expense
      ? {
          date: expense.date,
          supplier: expense.supplier,
          description: expense.description ?? "",
          currency: expense.currency,
          locationId: expense.locationId ?? NONE,
          category: expense.category,
          method: expense.method,
          amount: moneyInput(expense.amountMinor, expense.currency),
          vatRatePercent: expense.vatRatePercent == null ? NONE : String(expense.vatRatePercent),
          vatAmount: moneyInput(expense.vatAmountMinor, expense.currency),
          recurringCostId: expense.recurringCostId ?? NONE,
          notes: expense.notes ?? "",
        }
      : {
          date: defaultDate,
          supplier: "",
          description: "",
          currency: businesses[0]?.currency ?? "",
          locationId: NONE,
          category: "SUPPLIES",
          method: "CARD",
          amount: "",
          vatRatePercent: NONE,
          vatAmount: "",
          recurringCostId: NONE,
          notes: "",
        }
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<ExpenseForm>) => setForm((current) => ({ ...current, ...patch }))
  const business = businesses.find((item) => item.currency === form.currency)
  const placeOptions = business ? locationsForBusiness(business, { businesses, locations }) : []
  const linkOptions = regularCosts.filter((cost) => cost.currency === form.currency)

  const save = async () => {
    setSaving(true)
    setError(null)
    const body = {
      ...form,
      locationId: form.locationId === NONE ? null : form.locationId,
      vatRatePercent: form.vatRatePercent === NONE ? null : form.vatRatePercent,
      vatAmount: business?.vatCountry ? form.vatAmount : "",
      recurringCostId: form.recurringCostId === NONE ? null : form.recurringCostId,
    }
    const problem = await sendJson(expense ? `${COSTS_API}/expenses/${expense.id}` : `${COSTS_API}/expenses`, expense ? "PATCH" : "POST", body)
    setSaving(false)
    if (problem) return setError(problem)
    onOpenChange(false)
    onSaved()
  }

  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      title={expense ? "Change paid cost" : "Add a paid cost"}
      description="Something you've paid for once, like cleaning supplies, a repair or a new mat."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date paid">
          <Input type="date" value={form.date} onChange={(event) => set({ date: event.target.value })} />
        </Field>
        <Field label="Paid to">
          <Input value={form.supplier} onChange={(event) => set({ supplier: event.target.value })} placeholder="Hardware shop" />
        </Field>
        <div className="sm:col-span-2">
          <Field label="What for (optional)">
            <Input value={form.description} onChange={(event) => set({ description: event.target.value })} placeholder="Replacement springs" />
          </Field>
        </div>
        {businesses.length > 1 ? (
          <Field label="Business">
            <Choice
              label="Business"
              value={form.currency}
              onChange={(value) => set({ currency: value, locationId: NONE, vatRatePercent: NONE, recurringCostId: NONE })}
              options={businesses.map((item) => ({ value: item.currency, label: `${item.name} (${item.currency.toUpperCase()})` }))}
            />
          </Field>
        ) : null}
        {placeOptions.length > 1 ? (
          <Field label="Location (optional)">
            <Choice
              label="Location"
              value={form.locationId}
              onChange={(value) => set({ locationId: value })}
              options={[{ value: NONE, label: "Not for one location" }, ...placeOptions.map((place) => ({ value: place.id, label: place.name }))]}
            />
          </Field>
        ) : null}
        <Field label="Type of cost" hint={form.category === "WAGES" ? WAGES_HINT : undefined}>
          <Choice label="Type of cost" value={form.category} onChange={(value) => set({ category: value })} options={labelsToOptions(COST_CATEGORY_LABELS)} />
        </Field>
        <Field label="How it was paid">
          <Choice label="How it was paid" value={form.method} onChange={(value) => set({ method: value })} options={labelsToOptions(PAYMENT_METHOD_LABELS)} />
        </Field>
        <Field label={`Amount paid${business ? ` (${business.currency.toUpperCase()})` : ""}`} hint="Including any VAT.">
          <Input inputMode="decimal" value={form.amount} onChange={(event) => set({ amount: event.target.value })} placeholder="42.50" />
        </Field>
        <Field label="VAT rate">
          <Choice label="VAT rate" value={form.vatRatePercent} onChange={(value) => set({ vatRatePercent: value })} options={vatChoices(business)} />
        </Field>
        {business?.vatCountry ? (
          <Field label="VAT on the receipt (optional)" hint="Leave empty and we'll work it out from the rate.">
            <Input inputMode="decimal" value={form.vatAmount} onChange={(event) => set({ vatAmount: event.target.value })} placeholder="7.95" />
          </Field>
        ) : null}
        {linkOptions.length > 0 ? (
          <Field label="Part of a regular cost? (optional)" hint="Pick one if this pays a regular cost, so it isn't counted twice.">
            <Choice
              label="Regular cost"
              value={form.recurringCostId}
              onChange={(value) => set({ recurringCostId: value })}
              options={[{ value: NONE, label: "No, a one-off" }, ...linkOptions.map((cost) => ({ value: cost.id, label: cost.name }))]}
            />
          </Field>
        ) : null}
        <div className="sm:col-span-2">
          <Field label="Notes (optional)">
            <Textarea rows={2} value={form.notes} onChange={(event) => set({ notes: event.target.value })} />
          </Field>
        </div>
      </div>
      <ErrorNote message={error} />
      <SaveFooter saving={saving} onCancel={() => onOpenChange(false)} onSave={() => void save()} />
    </Shell>
  )
}

// ----------------------------------------------------------------------------- Mark as paid

export type DuePayment = { costId: string; name: string; date: string; currency: string; amountMinor: number; frequency: string }

export function MarkPaidDialog({
  open,
  onOpenChange,
  payment,
  hasVat,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  payment: DuePayment
  hasVat: boolean
  onSaved: () => void
}) {
  const [date, setDate] = useState(payment.date)
  const [amount, setAmount] = useState(moneyInput(payment.amountMinor, payment.currency))
  const [vatAmount, setVatAmount] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const weekly = ["WEEKLY", "FORTNIGHTLY", "FOUR_WEEKLY"].includes(payment.frequency)

  const save = async () => {
    setSaving(true)
    setError(null)
    const problem = await sendJson(`${COSTS_API}/regular/${payment.costId}/paid`, "POST", { dueDate: payment.date, date, amount, vatAmount })
    setSaving(false)
    if (problem) return setError(problem)
    onOpenChange(false)
    onSaved()
  }

  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      title={`Mark ${payment.name} as paid`}
      description={`Due ${shortDate(payment.date, true)}, usually ${money(payment.amountMinor, payment.currency)}. Change the amount if this one was different.`}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date paid" hint={weekly ? "Within 3 days of the date it was due." : "In the same month it was due."}>
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </Field>
        <Field label={`Amount paid (${payment.currency.toUpperCase()})`} hint="Including any VAT.">
          <Input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        {hasVat ? (
          <Field label="VAT on the bill (optional)" hint="Leave empty and we'll work it out from the rate.">
            <Input inputMode="decimal" value={vatAmount} onChange={(event) => setVatAmount(event.target.value)} />
          </Field>
        ) : null}
      </div>
      <ErrorNote message={error} />
      <SaveFooter saving={saving} onCancel={() => onOpenChange(false)} onSave={() => void save()} label="Mark as paid" />
    </Shell>
  )
}

// ----------------------------------------------------------------------------- Stop

export function StopCostDialog({
  open,
  onOpenChange,
  cost,
  today,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  cost: RegularCostRow
  today: string
  onSaved: () => void
}) {
  const [endDate, setEndDate] = useState(cost.endDate ?? today)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    setSaving(true)
    setError(null)
    const problem = await sendJson(`${COSTS_API}/regular/${cost.id}`, "PATCH", { action: "stop", endDate })
    setSaving(false)
    if (problem) return setError(problem)
    onOpenChange(false)
    onSaved()
  }

  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      title={`Stop ${cost.name}`}
      description="Payments up to the last one still count, so past months don't change. Nothing after it counts."
    >
      <Field label="Date of the last payment">
        <Input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
      </Field>
      <ErrorNote message={error} />
      <SaveFooter saving={saving} onCancel={() => onOpenChange(false)} onSave={() => void save()} label="Stop it" />
    </Shell>
  )
}

"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
import type { AccountingBusiness, BusinessLocation } from "@/lib/accountancy/businesses"
import { locationsForBusiness } from "@/lib/accountancy/costs-input"
import { COST_CATEGORY_LABELS, FREQUENCY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/accountancy/money"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { COSTS_API, Choice, ErrorNote, Field, NONE, type RegularCostRow, labelsToOptions, moneyInput, sendJson, vatChoices, WAGES_HINT } from "./shared"

// Add or change a regular cost: rent, rates, a direct debit or a standing order. The parent
// mounts it fresh each time it opens, so the form starts from the cost being changed.

type Form = {
  name: string
  payee: string
  currency: string
  locationId: string
  category: string
  method: string
  amount: string
  vatRatePercent: string
  frequency: string
  startDate: string
  endDate: string
  notes: string
}

function emptyForm(businesses: readonly AccountingBusiness[], today: string): Form {
  return {
    name: "",
    payee: "",
    currency: businesses[0]?.currency ?? "",
    locationId: NONE,
    category: "RENT",
    method: "DIRECT_DEBIT",
    amount: "",
    vatRatePercent: NONE,
    frequency: "MONTHLY",
    startDate: today,
    endDate: "",
    notes: "",
  }
}

function formFrom(cost: RegularCostRow): Form {
  return {
    name: cost.name,
    payee: cost.payee ?? "",
    currency: cost.currency,
    locationId: cost.locationId ?? NONE,
    category: cost.category,
    method: cost.method,
    amount: moneyInput(cost.amountMinor, cost.currency),
    vatRatePercent: cost.vatRatePercent == null ? NONE : String(cost.vatRatePercent),
    frequency: cost.frequency,
    startDate: cost.startDate,
    endDate: cost.endDate ?? "",
    notes: cost.notes ?? "",
  }
}

export function RegularCostDialog({
  open,
  onOpenChange,
  cost,
  businesses,
  locations,
  today,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  cost: RegularCostRow | null
  businesses: AccountingBusiness[]
  locations: BusinessLocation[]
  today: string
  onSaved: () => void
}) {
  const [form, setForm] = useState<Form>(() => (cost ? formFrom(cost) : emptyForm(businesses, today)))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const set = (patch: Partial<Form>) => setForm((current) => ({ ...current, ...patch }))
  const business = businesses.find((item) => item.currency === form.currency)
  const placeOptions = business ? locationsForBusiness(business, { businesses, locations }) : []

  const save = async () => {
    setSaving(true)
    setError(null)
    const body = { ...form, locationId: form.locationId === NONE ? null : form.locationId, vatRatePercent: form.vatRatePercent === NONE ? null : form.vatRatePercent }
    const problem = await sendJson(cost ? `${COSTS_API}/regular/${cost.id}` : `${COSTS_API}/regular`, cost ? "PATCH" : "POST", body)
    setSaving(false)
    if (problem) return setError(problem)
    onOpenChange(false)
    onSaved()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{cost ? "Change regular cost" : "Add a regular cost"}</DialogTitle>
          <DialogDescription>
            Rent, rates, direct debits and standing orders. It counts as a cost every time it&apos;s due, so you only add it once.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input value={form.name} onChange={(event) => set({ name: event.target.value })} placeholder="Rent" />
          </Field>
          <Field label="Paid to">
            <Input value={form.payee} onChange={(event) => set({ payee: event.target.value })} placeholder="Main Street Properties" />
          </Field>
          {businesses.length > 1 ? (
            <Field label="Business">
              <Choice
                label="Business"
                value={form.currency}
                onChange={(value) => set({ currency: value, locationId: NONE, vatRatePercent: NONE })}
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
          <Field label="How it's paid">
            <Choice label="How it's paid" value={form.method} onChange={(value) => set({ method: value })} options={labelsToOptions(PAYMENT_METHOD_LABELS)} />
          </Field>
          <Field label={`Amount each time${business ? ` (${business.currency.toUpperCase()})` : ""}`} hint="Including any VAT.">
            <Input inputMode="decimal" value={form.amount} onChange={(event) => set({ amount: event.target.value })} placeholder="850.00" />
          </Field>
          <Field label="VAT in it">
            <Choice label="VAT in it" value={form.vatRatePercent} onChange={(value) => set({ vatRatePercent: value })} options={vatChoices(business)} />
          </Field>
          <Field label="How often">
            <Choice label="How often" value={form.frequency} onChange={(value) => set({ frequency: value })} options={labelsToOptions(FREQUENCY_LABELS)} />
          </Field>
          <Field label="First payment">
            <Input type="date" value={form.startDate} onChange={(event) => set({ startDate: event.target.value })} />
          </Field>
          <Field label="Last payment (optional)" hint="Leave empty if it keeps going.">
            <Input type="date" value={form.endDate} onChange={(event) => set({ endDate: event.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Notes (optional)">
              <Textarea rows={2} value={form.notes} onChange={(event) => set({ notes: event.target.value })} />
            </Field>
          </div>
        </div>
        {cost ? (
          <p className="text-xs text-gray-500">
            A new amount changes every payment not marked as paid, including past ones. If the price went up from a date, stop this one and add a new one.
          </p>
        ) : null}
        <ErrorNote message={error} />
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving} className="bg-violet-600 hover:bg-violet-700">
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

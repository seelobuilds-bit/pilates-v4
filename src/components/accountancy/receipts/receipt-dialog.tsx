"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import { COST_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/accountancy/money"
import { buildReceiptFileName, receiptExtension } from "@/lib/accountancy/receipt-logic"
import type { ReceiptView } from "@/lib/accountancy/receipts-service"
import { receiptsApi } from "./upload-receipt"
import { friendlyErrorMessage } from "@/lib/plain-words"

// Check or fix a receipt's details, or turn it into a cost. In "cost" mode the details are saved
// to the receipt first (so the file name matches), then one cost is made from it.

export type ReceiptDialogMode = "edit" | "cost"

function minorToInput(value: number | null) {
  return value === null ? "" : (value / 100).toFixed(2)
}

export function ReceiptDialog({
  receipt,
  mode,
  businesses,
  onClose,
  onSaved,
}: {
  receipt: ReceiptView | null
  mode: ReceiptDialogMode
  businesses: AccountingBusiness[]
  onClose: () => void
  onSaved: (receipt: ReceiptView, addedToCosts: boolean) => void
}) {
  const [date, setDate] = useState("")
  const [category, setCategory] = useState("OTHER")
  const [supplier, setSupplier] = useState("")
  const [currency, setCurrency] = useState("")
  const [total, setTotal] = useState("")
  const [vat, setVat] = useState("")
  const [method, setMethod] = useState("CARD")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!receipt) return
    setDate(receipt.receiptDate ?? "")
    setCategory(receipt.category)
    setSupplier(receipt.supplier ?? "")
    setCurrency(receipt.currency ?? (businesses.length === 1 ? businesses[0].currency : ""))
    setTotal(minorToInput(receipt.totalMinor))
    setVat(minorToInput(receipt.vatMinor))
    setMethod("CARD")
    setError(null)
    setSaving(false)
  }, [receipt, businesses])

  if (!receipt) return null
  const isCost = mode === "cost"
  const symbol = currency === "gbp" ? "£" : currency === "eur" ? "€" : ""
  const newName = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? buildReceiptFileName({ date, category, supplier, extension: receiptExtension(receipt.mimeType, receipt.originalFileName) })
    : null

  const save = async () => {
    setError(null)
    if (!date) return setError("Pick the date on the receipt")
    if (!currency) return setError("Pick which business this is for")
    if (isCost && !supplier.trim()) return setError("Add who it was paid to")
    if (isCost && !total.trim()) return setError("Add the total paid")
    setSaving(true)
    try {
      const saved = await receiptsApi.update(receipt.id, { receiptDate: date, category, supplier, currency, total, vat })
      if (isCost) await receiptsApi.addToCosts(receipt.id, method)
      onSaved(saved, isCost)
    } catch (caught) {
      setError(friendlyErrorMessage(caught, "Something went wrong. Please try again."))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (!open && !saving ? onClose() : undefined)}>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isCost ? "Add to costs" : "Receipt details"}</DialogTitle>
          <DialogDescription>
            {isCost
              ? "Check the details, then it goes into Costs for your accounts."
              : "Fix anything we read wrong. The file is renamed to match."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="receipt-date">Date on the receipt</Label>
              <Input id="receipt-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(COST_CATEGORY_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="receipt-supplier">Paid to</Label>
            <Input
              id="receipt-supplier"
              value={supplier}
              maxLength={120}
              placeholder="e.g. Electric Ireland"
              onChange={(event) => setSupplier(event.target.value)}
            />
          </div>

          {businesses.length > 1 ? (
            <div className="space-y-1.5">
              <Label>Which business</Label>
              <Select value={currency || undefined} onValueChange={setCurrency}>
                <SelectTrigger>
                  <SelectValue placeholder="Pick a business" />
                </SelectTrigger>
                <SelectContent>
                  {businesses.map((business) => (
                    <SelectItem key={business.key} value={business.currency}>
                      {business.name} ({business.currency.toUpperCase()})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="receipt-total">Total paid {symbol ? `(${symbol})` : ""}</Label>
              <Input id="receipt-total" inputMode="decimal" placeholder="0.00" value={total} onChange={(event) => setTotal(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="receipt-vat">VAT in that {symbol ? `(${symbol})` : ""}</Label>
              <Input id="receipt-vat" inputMode="decimal" placeholder="None" value={vat} onChange={(event) => setVat(event.target.value)} />
            </div>
          </div>

          {isCost ? (
            <div className="space-y-1.5">
              <Label>Paid by</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {newName ? (
            <p className="break-words rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
              Saved as <span className="font-medium text-gray-900">{newName}</span>
            </p>
          ) : null}
          {!isCost && receipt.expenseId ? (
            <p className="text-xs text-gray-500">This receipt is already in your costs. Changes here don&apos;t change that cost.</p>
          ) : null}
          {error ? <p className="text-sm text-red-600">{error}</p> : null}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button className="bg-violet-600 hover:bg-violet-700" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {isCost ? "Add to costs" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

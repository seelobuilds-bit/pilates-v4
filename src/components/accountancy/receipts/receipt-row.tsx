"use client"

import { AlertTriangle, CheckCircle2, Download, Eye, FileText, Pencil, PlusCircle, RefreshCw, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import { COST_CATEGORY_LABELS, formatMoneyMinor } from "@/lib/accountancy/money"
import type { ReceiptView } from "@/lib/accountancy/receipts-service"
import { receiptsApi } from "./upload-receipt"

export function formatReceiptDate(value: string | null) {
  if (!value) return "No date"
  const date = new Date(`${value}T12:00:00Z`)
  return date.toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

const SHOWABLE_IMAGES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"])

export function ReceiptThumb({ receipt }: { receipt: ReceiptView }) {
  if (SHOWABLE_IMAGES.has(receipt.mimeType)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- private file from our own owner-only route
      <img
        src={receiptsApi.fileUrl(receipt.id)}
        alt=""
        loading="lazy"
        className="h-16 w-16 shrink-0 rounded-lg border border-gray-200 bg-gray-50 object-cover"
      />
    )
  }
  return (
    <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-gray-500">
      <FileText className="h-6 w-6" />
      <span className="mt-0.5 text-[10px] font-semibold uppercase">{receipt.mimeType === "application/pdf" ? "PDF" : "Photo"}</span>
    </div>
  )
}

export type ReceiptRowActions = {
  onEdit: (receipt: ReceiptView) => void
  onDelete: (receipt: ReceiptView) => void
  onAddToCosts: (receipt: ReceiptView) => void
  onReread?: (receipt: ReceiptView) => void
  busyId: string | null
}

export function ReceiptRow({
  receipt,
  businesses,
  actions,
}: {
  receipt: ReceiptView
  businesses: AccountingBusiness[]
  actions: ReceiptRowActions
}) {
  const business = businesses.find((item) => item.currency === receipt.currency)
  const busy = actions.busyId === receipt.id
  const typeLabel = COST_CATEGORY_LABELS[receipt.category as keyof typeof COST_CATEGORY_LABELS] ?? "Other"
  return (
    <div className="space-y-3 py-3">
      <div className="flex gap-3">
        <a href={receiptsApi.fileUrl(receipt.id)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${receipt.fileName}`}>
          <ReceiptThumb receipt={receipt} />
        </a>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="break-words text-sm font-medium text-gray-900">{receipt.fileName}</p>
          <p className="text-xs text-gray-500">
            {formatReceiptDate(receipt.receiptDate)}
            {receipt.supplier ? ` · ${receipt.supplier}` : ""} · {typeLabel}
            {businesses.length > 1 ? ` · ${business?.name ?? "Business not picked"}` : ""}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {receipt.totalMinor !== null && receipt.currency ? (
              <span className="text-sm font-semibold text-gray-900">{formatMoneyMinor(receipt.totalMinor, receipt.currency)}</span>
            ) : (
              <span className="text-xs text-gray-400">No total yet</span>
            )}
            {receipt.vatMinor !== null && receipt.vatMinor > 0 && receipt.currency ? (
              <span className="text-xs text-gray-500">incl. {formatMoneyMinor(receipt.vatMinor, receipt.currency)} VAT</span>
            ) : null}
            {receipt.expenseId ? (
              <Badge variant="success" className="gap-1">
                <CheckCircle2 className="h-3 w-3" /> In costs
              </Badge>
            ) : null}
            {receipt.needsCheck ? (
              <Badge variant="warning" className="gap-1">
                <AlertTriangle className="h-3 w-3" /> Check
              </Badge>
            ) : null}
          </div>
          {receipt.checkReasons.length > 0 ? (
            <p className={receipt.needsCheck ? "text-xs text-amber-700" : "text-xs text-gray-400"}>{receipt.checkReasons.join(" ")}</p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline" className="h-9">
          <a href={receiptsApi.fileUrl(receipt.id)} target="_blank" rel="noopener noreferrer">
            <Eye className="mr-1.5 h-4 w-4" /> Open
          </a>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-9">
          <a href={receiptsApi.fileUrl(receipt.id, true)}>
            <Download className="mr-1.5 h-4 w-4" /> Download
          </a>
        </Button>
        <Button size="sm" variant="outline" className="h-9" disabled={busy} onClick={() => actions.onEdit(receipt)}>
          <Pencil className="mr-1.5 h-4 w-4" /> Edit
        </Button>
        {!receipt.expenseId ? (
          <Button size="sm" variant="outline" className="h-9" disabled={busy} onClick={() => actions.onAddToCosts(receipt)}>
            <PlusCircle className="mr-1.5 h-4 w-4" /> Add to costs
          </Button>
        ) : null}
        {actions.onReread && receipt.needsCheck ? (
          <Button size="sm" variant="outline" className="h-9" disabled={busy} onClick={() => actions.onReread?.(receipt)}>
            <RefreshCw className={`mr-1.5 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> Read again
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          className="h-9 text-red-600 hover:bg-red-50 hover:text-red-700"
          disabled={busy}
          onClick={() => actions.onDelete(receipt)}
        >
          <Trash2 className="mr-1.5 h-4 w-4" /> Delete
        </Button>
      </div>
    </div>
  )
}

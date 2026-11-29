"use client"

import { useEffect, useState } from "react"
import { Loader2, ReceiptText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"
import { friendlyErrorMessage } from "@/lib/plain-words"

// The Receipts tab in a customer's account: every payment they made at the
// studio, each opening its full receipt.

type ReceiptRow = {
  id: string
  receiptNumber: string
  paidAt: string
  description: string
  amountLabel: string
  refunded: boolean
  partlyRefunded: boolean
  receiptPath: string
}

export function ClientReceiptsPanel({ subdomain, primaryColor }: { subdomain: string; primaryColor: string }) {
  const [receipts, setReceipts] = useState<ReceiptRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetch(`/api/booking/${encodeURIComponent(subdomain)}/my-receipts`, {
      headers: storedClientAuthHeaders(subdomain),
      cache: "no-store",
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as { receipts?: ReceiptRow[]; error?: string } | null
        if (!response.ok || !body?.receipts) throw new Error(body?.error || "Your receipts could not be loaded.")
        if (!cancelled) setReceipts(body.receipts)
      })
      .catch((caught) => {
        if (!cancelled) setError(friendlyErrorMessage(caught, "Your receipts could not be loaded."))
      })
    return () => {
      cancelled = true
    }
  }, [subdomain])

  if (error) {
    return <p className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>
  }
  if (!receipts) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    )
  }
  if (receipts.length === 0) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="p-8 text-center text-sm text-gray-500">
          <ReceiptText className="mx-auto mb-3 h-8 w-8 text-gray-300" />
          Your receipts appear here after you pay for a class, pack or membership.
        </CardContent>
      </Card>
    )
  }
  return (
    <div className="space-y-3">
      <h3 className="font-semibold text-gray-900">Receipts</h3>
      {receipts.map((receipt) => (
        <Card key={receipt.id} className="border-0 shadow-sm">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-medium text-gray-900">{receipt.description}</p>
              <p className="text-sm text-gray-500">
                {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(receipt.paidAt))}
                {receipt.refunded ? " · Refunded" : receipt.partlyRefunded ? " · Partly refunded" : ""}
              </p>
            </div>
            <div className="flex items-center justify-between gap-3 sm:justify-end">
              <span className="font-semibold tabular-nums text-gray-900">{receipt.amountLabel}</span>
              <Button asChild size="sm" variant="outline" style={{ borderColor: primaryColor, color: primaryColor }}>
                <a href={receipt.receiptPath} target="_blank" rel="noopener noreferrer">
                  <ReceiptText className="mr-2 h-4 w-4" />
                  View receipt
                </a>
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

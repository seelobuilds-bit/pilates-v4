"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, Mail, ReceiptText } from "lucide-react"
import { Button } from "@/components/ui/button"

// "View receipt" and "Email receipt" for each payment on the studio's client
// page. The list is fetched once per client and shared by every payment row.

export type ClientPaymentReceiptInfo = {
  receiptPath: string
  lastSentAt: string | null
  lastSentTo: string | null
  lastSentBy: string | null
  sendCount: number
}

type ReceiptsPayload = {
  receipts: Record<string, ClientPaymentReceiptInfo>
  clientHasEmail: boolean
}

export function useClientPaymentReceipts(clientId: string, refreshKey?: unknown) {
  const [payload, setPayload] = useState<ReceiptsPayload | null>(null)
  const load = useCallback(async () => {
    const response = await fetch(`/api/studio/clients/${encodeURIComponent(clientId)}/receipts`, { cache: "no-store" }).catch(() => null)
    if (!response?.ok) return
    setPayload((await response.json().catch(() => null)) as ReceiptsPayload | null)
  }, [clientId])
  useEffect(() => {
    void load()
  }, [load, refreshKey])
  return { receipts: payload?.receipts || {}, clientHasEmail: payload?.clientHasEmail ?? true, reload: load }
}

function sentLabel(info: ClientPaymentReceiptInfo) {
  if (!info.lastSentAt) return null
  const when = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(info.lastSentAt))
  return `Receipt emailed ${when}${info.lastSentTo ? ` to ${info.lastSentTo}` : ""}${
    info.lastSentBy && info.lastSentBy !== "Automatic" ? ` by ${info.lastSentBy}` : info.lastSentBy === "Automatic" ? " (automatic)" : ""
  }`
}

export function ClientPaymentReceiptActions({
  clientId,
  paymentId,
  receipt,
  clientHasEmail,
  onSent,
}: {
  clientId: string
  paymentId: string
  receipt: ClientPaymentReceiptInfo | undefined
  clientHasEmail: boolean
  onSent?: () => void
}) {
  const [sending, setSending] = useState(false)
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null)
  if (!receipt) return null

  async function send() {
    setSending(true)
    setFeedback(null)
    try {
      const response = await fetch(
        `/api/studio/clients/${encodeURIComponent(clientId)}/receipts/${encodeURIComponent(paymentId)}`,
        { method: "POST" }
      )
      const body = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null
      setFeedback({
        tone: response.ok && body?.ok ? "success" : "error",
        text: body?.message || (response.ok ? "Receipt emailed." : "The receipt could not be emailed."),
      })
      if (response.ok) onSent?.()
    } catch {
      setFeedback({ tone: "error", text: "The receipt could not be emailed. Check your connection and try again." })
    } finally {
      setSending(false)
    }
  }

  const sent = sentLabel(receipt)
  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm" className="h-8 bg-white text-xs">
          <a href={receipt.receiptPath} target="_blank" rel="noopener noreferrer">
            <ReceiptText className="mr-2 h-3.5 w-3.5" />
            View receipt
          </a>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 bg-white text-xs"
          disabled={sending || !clientHasEmail}
          title={clientHasEmail ? undefined : "This customer has no email address"}
          onClick={() => void send()}
        >
          {sending ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Mail className="mr-2 h-3.5 w-3.5" />}
          Email receipt
        </Button>
      </div>
      {sent ? <p className="text-xs text-gray-500">{sent}</p> : null}
      {feedback ? (
        <p className={`text-xs ${feedback.tone === "success" ? "text-emerald-700" : "text-red-700"}`} role="status">
          {feedback.text}
        </p>
      ) : null}
    </div>
  )
}

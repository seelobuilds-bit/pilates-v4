"use client"

import { useState } from "react"
import { Loader2, PauseCircle, PlayCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { storedClientAuthHeaders } from "@/lib/client-browser-session"

// "Paused until…", "Restart now" and "Cancel pause" on a member's plan card in
// their account, for studios that let members end a pause early.

type PauseStatus =
  | { state: "none" }
  | { state: "scheduled"; intervalStart: string; intervalEnd: string }
  | { state: "in_progress"; intervalStart: string; intervalEnd: string }

type RestartPreview = {
  available: boolean
  amount: number | null
  currency: string
  credits: number | null
  periodStart: string
  periodEnd: string | null
  laterBookings?: number
} | null

function longDate(value: string | null | undefined) {
  if (!value) return ""
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }).format(new Date(value))
}

function money(amount: number | null | undefined, currency: string) {
  if (typeof amount !== "number") return "your membership price"
  try {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency: (currency || "eur").toUpperCase() }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency.toUpperCase()}`
  }
}

export function MembershipPauseRestart({
  subdomain,
  planId,
  planTitle,
  pauseStatus,
  restartPreview,
  canEndPauseEarly,
  pricePerCycle,
  currency,
  primaryColor,
  onChanged,
}: {
  subdomain: string
  planId: string
  planTitle: string
  pauseStatus: PauseStatus | undefined
  restartPreview: RestartPreview | undefined
  canEndPauseEarly: boolean
  pricePerCycle: number | null
  currency: string
  primaryColor: string
  onChanged: () => void | Promise<void>
}) {
  const [confirming, setConfirming] = useState<"end_now" | "cancel_scheduled" | null>(null)
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null)
  // Studios that keep members' pause controls off show exactly what they showed before.
  // The result message stays after a restart, when the pause itself has gone.
  if (!canEndPauseEarly || ((!pauseStatus || pauseStatus.state === "none") && !message)) return null
  const status: PauseStatus = pauseStatus || { state: "none" }

  async function submit(action: "end_now" | "cancel_scheduled") {
    setWorking(true)
    setMessage(null)
    try {
      const response = await fetch(`/api/booking/${encodeURIComponent(subdomain)}/membership-pause`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...storedClientAuthHeaders(subdomain) },
        body: JSON.stringify({ bookingPlanId: planId, action }),
      })
      const body = (await response.json().catch(() => null)) as { message?: string; error?: string } | null
      setMessage({
        tone: response.ok ? "success" : "error",
        text: body?.message || body?.error || (response.ok ? "Done." : "That didn't work. Nothing was changed."),
      })
      setConfirming(null)
      await onChanged()
    } catch {
      setMessage({ tone: "error", text: "That didn't work. Check your connection and try again." })
    } finally {
      setWorking(false)
    }
  }

  const showRestart = status.state === "in_progress" && restartPreview?.available
  const showCancel = status.state === "scheduled"

  return (
    <div className="mt-4 space-y-3">
      {status.state === "in_progress" ? (
        <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">
          <p className="flex items-center gap-2 font-medium">
            <PauseCircle className="h-4 w-4" /> Paused until {longDate(status.intervalEnd)}
          </p>
          <p className="mt-1">
            No classes and no payment until then. Your next payment is {money(pricePerCycle, currency)} on{" "}
            {longDate(status.intervalEnd)}.
          </p>
        </div>
      ) : null}
      {message ? (
        <p
          role="status"
          className={`rounded-lg p-3 text-sm ${message.tone === "success" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}
        >
          {message.text}
        </p>
      ) : null}
      {showRestart || showCancel ? (
        <div className="flex flex-wrap gap-2">
          {showRestart ? (
            <Button type="button" size="sm" style={{ backgroundColor: primaryColor }} onClick={() => setConfirming("end_now")}>
              <PlayCircle className="mr-2 h-4 w-4" /> Restart now
            </Button>
          ) : null}
          {showCancel ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setConfirming("cancel_scheduled")}>
              Cancel pause
            </Button>
          ) : null}
        </div>
      ) : null}

      <Dialog open={confirming !== null} onOpenChange={(open) => (!open && !working ? setConfirming(null) : undefined)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{confirming === "end_now" ? "Restart your membership today?" : "Cancel your planned pause?"}</DialogTitle>
          </DialogHeader>
          {confirming === "end_now" && restartPreview ? (
            <div className="space-y-3 text-sm text-gray-700">
              <p>
                We&apos;ll take <strong>{money(restartPreview.amount, restartPreview.currency)}</strong> today from your saved card for{" "}
                <strong>{planTitle}</strong>.
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  {restartPreview.credits ?? "Your usual"} class{restartPreview.credits === 1 ? "" : "es"} from today to{" "}
                  {longDate(restartPreview.periodEnd)}.
                </li>
                <li>Your next payment will be on {longDate(restartPreview.periodEnd)}.</li>
                {(restartPreview.laterBookings || 0) > 0 ? (
                  <li>
                    {restartPreview.laterBookings} class{restartPreview.laterBookings === 1 ? "" : "es"} you booked for after{" "}
                    {longDate(restartPreview.periodEnd)} {restartPreview.laterBookings === 1 ? "is" : "are"} cancelled; you can book{" "}
                    {restartPreview.laterBookings === 1 ? "it" : "them"} again.
                  </li>
                ) : null}
              </ul>
            </div>
          ) : null}
          {confirming === "cancel_scheduled" && status.state === "scheduled" ? (
            <p className="text-sm text-gray-700">
              Your membership will renew as normal on {longDate(status.intervalStart)}. Any classes that were cancelled when you
              booked the pause are not re-booked.
            </p>
          ) : null}
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <Button type="button" variant="outline" className="flex-1" disabled={working} onClick={() => setConfirming(null)}>
              {confirming === "end_now" ? "Stay paused" : "Keep my pause"}
            </Button>
            <Button
              type="button"
              className="flex-1"
              style={{ backgroundColor: primaryColor }}
              disabled={working}
              onClick={() => confirming && void submit(confirming)}
            >
              {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {confirming === "end_now" ? `Restart and pay ${money(restartPreview?.amount, restartPreview?.currency || currency)}` : "Cancel pause"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

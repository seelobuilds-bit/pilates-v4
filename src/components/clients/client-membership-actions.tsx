"use client"

import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, CalendarClock, Loader2, PauseCircle, PlayCircle, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { formatCurrency } from "@/lib/utils"

// Pause, planned-pause, restart-today, retry-now and renewal-restart controls
// for one membership card on the studio's client page (Bookings & Commerce).

type PauseStatus =
  | { state: "none" }
  | { state: "scheduled"; intervalStart: string; intervalEnd: string }
  | { state: "in_progress"; intervalStart: string; intervalEnd: string }

type RetryState = {
  kind: "none" | "retry_scheduled" | "card_needed" | "bank_check_needed" | "studio_review" | "stopped_after_retries" | "processing"
  declinedAt: string | null
  amount: number | null
  currency: string
  reason: string | null
  planMessage: string | null
  nextTryAt: string | null
  triesUsed: number
  maxTries: number
  paymentLinkOpen: boolean
  canRetryNow: boolean
  blockedReason: string | null
}

type RenewalSetupState =
  | { kind: "none" }
  | { kind: "switching_on"; renewsAt: string }
  | {
      kind: "needs_decision"
      ranOutAt: string | null
      amount: number | null
      currency: string
      credits: number | null
      periodStart: string
      periodEnd: string | null
      canRestart: boolean
      unavailableReason: string | null
    }
  | { kind: "restart_requested"; requestedAt: string | null }
  | { kind: "restart_failed"; reason: string | null }
  | { kind: "letting_end"; decidedAt: string | null }

type MembershipActionsPayload = {
  pause: PauseStatus
  pauseOptions: Array<{ periodOffset: number; intervalStart: string; intervalEnd: string }>
  restart: null | {
    available: boolean
    unavailableReason: string | null
    amount: number | null
    currency: string
    credits: number | null
    periodStart: string
    periodEnd: string | null
    laterBookings: number
  }
  retry: RetryState | null
  renewalSetup?: RenewalSetupState
}

type DialogKind =
  | "pause"
  | "cancel_pause"
  | "end_pause_now"
  | "retry_payment_now"
  | "restart_renewal_now"
  | "let_membership_end"
  | null

function shortDate(value: string | null | undefined) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(date)
}

function money(amount: number | null | undefined, currency: string) {
  return typeof amount === "number" ? formatCurrency(amount, currency) : "the membership price"
}

export function ClientMembershipActions({
  clientId,
  planId,
  onChanged,
}: {
  clientId: string
  planId: string
  onChanged?: () => void
}) {
  const endpoint = `/api/studio/clients/${encodeURIComponent(clientId)}/booking-plans/${encodeURIComponent(planId)}/membership-actions`
  const [data, setData] = useState<MembershipActionsPayload | null>(null)
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [periodOffset, setPeriodOffset] = useState(0)
  const [working, setWorking] = useState(false)
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null)

  const load = useCallback(async () => {
    const response = await fetch(endpoint, { cache: "no-store" }).catch(() => null)
    if (!response?.ok) return
    setData((await response.json().catch(() => null)) as MembershipActionsPayload | null)
  }, [endpoint])

  useEffect(() => {
    void load()
  }, [load])

  async function run(action: Exclude<DialogKind, null>) {
    setWorking(true)
    setFeedback(null)
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "pause" ? { action, periodOffset } : { action }),
      })
      const body = (await response.json().catch(() => null)) as { ok?: boolean; message?: string; error?: string } | null
      const text = body?.message || body?.error || (response.ok ? "Done." : "That didn't work. Nothing was changed.")
      setFeedback({ tone: response.ok && body?.ok !== false ? "success" : "error", text })
      setDialog(null)
      await load()
      onChanged?.()
    } catch {
      setFeedback({ tone: "error", text: "That didn't work. Check your connection and try again." })
    } finally {
      setWorking(false)
    }
  }

  if (!data) return null
  const { pause, pauseOptions, restart, retry } = data
  const renewalSetup: RenewalSetupState = data.renewalSetup || { kind: "none" }
  const selectedPause = pauseOptions.find((option) => option.periodOffset === periodOffset) || pauseOptions[0]
  const retryAmount = retry ? money(retry.amount, retry.currency) : ""
  // A membership whose renewal never switched on has its own message below.
  const showRetry = retry && retry.kind !== "none" && renewalSetup.kind === "none"
  const restartAmount = renewalSetup.kind === "needs_decision" ? money(renewalSetup.amount, renewalSetup.currency) : ""

  return (
    <div className="mt-3 space-y-3">
      {pause.state === "in_progress" ? (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">
          <p className="flex items-center gap-2 font-medium">
            <PauseCircle className="h-4 w-4" /> Paused until {shortDate(pause.intervalEnd)}
          </p>
          <p className="mt-0.5 text-xs text-teal-800">
            Paused {shortDate(pause.intervalStart)} to {shortDate(pause.intervalEnd)}. No classes and no payment in this time.
          </p>
          {restart && !restart.available && restart.unavailableReason ? (
            <p className="mt-1 text-xs text-teal-800">{restart.unavailableReason}</p>
          ) : null}
        </div>
      ) : null}
      {pause.state === "scheduled" ? (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">
          <p className="flex items-center gap-2 font-medium">
            <CalendarClock className="h-4 w-4" /> Pause booked: {shortDate(pause.intervalStart)} to {shortDate(pause.intervalEnd)}
          </p>
          <p className="mt-0.5 text-xs text-teal-800">No payment and no membership classes in that time.</p>
        </div>
      ) : null}

      {showRetry ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {retry.kind === "processing"
                ? "The renewal payment is being taken now."
                : retry.declinedAt
                  ? `${retryAmount} renewal declined on ${shortDate(retry.declinedAt)}${retry.reason ? ` (${retry.reason})` : ""}.`
                  : retry.planMessage || "Automatic renewal is on hold."}{" "}
              {retry.kind === "retry_scheduled"
                ? retry.nextTryAt
                  ? `Next automatic try: ${shortDate(retry.nextTryAt)}. ${retry.triesUsed} of ${retry.maxTries} tries used.`
                  : ""
                : retry.kind === "card_needed" || retry.kind === "bank_check_needed"
                  ? "The member needs to update their card in their account, or you can send them a payment link."
                  : retry.kind === "stopped_after_retries"
                    ? "Automatic tries have finished. The member has been asked to update their card, or you can send them a payment link."
                    : retry.kind === "studio_review"
                      ? "Renewals have stopped until this is checked. The member can add a card in their account, or you can send them a payment link."
                      : ""}
            </span>
          </p>
          {retry.paymentLinkOpen ? (
            <p className="mt-1 text-xs">
              A payment link for this membership is open or waiting for a check. Paying it replaces this membership, so its renewal waits.
            </p>
          ) : null}
        </div>
      ) : null}

      {renewalSetup.kind !== "none" ? (
        <div
          className={`rounded-lg border px-3 py-2 text-sm ${
            renewalSetup.kind === "needs_decision" || renewalSetup.kind === "restart_failed"
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-teal-200 bg-teal-50 text-teal-900"
          }`}
        >
          <p className="flex items-start gap-2">
            {renewalSetup.kind === "needs_decision" || renewalSetup.kind === "restart_failed" ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <RefreshCw className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>
              {renewalSetup.kind === "switching_on"
                ? `Renewal didn't switch on when this was bought. That was our fault, not the member's. It switches on by itself and renews on ${shortDate(renewalSetup.renewsAt)}.`
                : renewalSetup.kind === "needs_decision"
                  ? `This membership ran out on ${shortDate(renewalSetup.ranOutAt)} without renewing, because its renewal never switched on after purchase. That was our fault, not the member's. You can restart it today or let it end.`
                  : renewalSetup.kind === "restart_requested"
                    ? "Restarting. The payment is taken from their saved card within about 10 minutes and shows here."
                    : renewalSetup.kind === "restart_failed"
                      ? "Renewal couldn't be switched on with their saved card. Send them a payment link instead."
                      : "You chose to let this membership end. Nothing more is charged."}
            </span>
          </p>
          {renewalSetup.kind === "needs_decision" && !renewalSetup.canRestart && renewalSetup.unavailableReason ? (
            <p className="mt-1 text-xs">{renewalSetup.unavailableReason}</p>
          ) : null}
        </div>
      ) : null}

      {feedback ? (
        <div
          className={`rounded-lg px-3 py-2 text-sm ${
            feedback.tone === "success"
              ? "border border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border border-red-200 bg-red-50 text-red-700"
          }`}
          role="status"
        >
          {feedback.text}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {pause.state === "in_progress" && restart?.available ? (
          <Button type="button" size="sm" onClick={() => setDialog("end_pause_now")}>
            <PlayCircle className="mr-2 h-4 w-4" /> End pause now
          </Button>
        ) : null}
        {pause.state === "scheduled" ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setDialog("cancel_pause")}>
            Cancel pause
          </Button>
        ) : null}
        {pauseOptions.length > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setPeriodOffset(pauseOptions[0].periodOffset)
              setDialog("pause")
            }}
          >
            <PauseCircle className="mr-2 h-4 w-4" /> Pause membership
          </Button>
        ) : null}
        {renewalSetup.kind === "needs_decision" && renewalSetup.canRestart ? (
          <Button type="button" size="sm" onClick={() => setDialog("restart_renewal_now")}>
            <PlayCircle className="mr-2 h-4 w-4" /> Restart membership
          </Button>
        ) : null}
        {renewalSetup.kind === "needs_decision" || renewalSetup.kind === "restart_failed" ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setDialog("let_membership_end")}>
            Let it end
          </Button>
        ) : null}
        {retry?.canRetryNow && renewalSetup.kind === "none" ? (
          <Button type="button" size="sm" onClick={() => setDialog("retry_payment_now")}>
            <RefreshCw className="mr-2 h-4 w-4" /> Retry payment now
          </Button>
        ) : null}
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => (!open && !working ? setDialog(null) : undefined)}>
        <DialogContent className="max-w-md">
          {dialog === "end_pause_now" && restart ? (
            <>
              <DialogHeader>
                <DialogTitle>End the pause today?</DialogTitle>
                <DialogDescription>The membership restarts today with a fresh period.</DialogDescription>
              </DialogHeader>
              <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
                <li>{money(restart.amount, restart.currency)} is taken today from the member&apos;s saved card.</li>
                <li>
                  {restart.credits ?? "The usual"} class{restart.credits === 1 ? "" : "es"}, {shortDate(restart.periodStart)} to{" "}
                  {shortDate(restart.periodEnd)}.
                </li>
                <li>Next payment: {shortDate(restart.periodEnd)}.</li>
                {restart.laterBookings > 0 ? (
                  <li>
                    {restart.laterBookings} class{restart.laterBookings === 1 ? "" : "es"} already booked for after{" "}
                    {shortDate(restart.periodEnd)} {restart.laterBookings === 1 ? "is" : "are"} cancelled and can be booked again.
                  </li>
                ) : null}
              </ul>
              <p className="text-xs text-gray-500">
                If the card is declined, it is handled like any declined renewal: it is retried automatically.
              </p>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={working} onClick={() => setDialog(null)}>
                  Keep paused
                </Button>
                <Button type="button" disabled={working} onClick={() => void run("end_pause_now")}>
                  {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  End pause and take {money(restart.amount, restart.currency)}
                </Button>
              </DialogFooter>
            </>
          ) : null}
          {dialog === "cancel_pause" && pause.state === "scheduled" ? (
            <>
              <DialogHeader>
                <DialogTitle>Cancel the planned pause?</DialogTitle>
                <DialogDescription>
                  The membership renews as normal on {shortDate(pause.intervalStart)}. Classes that were cancelled when the pause was
                  booked are not re-booked.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={working} onClick={() => setDialog(null)}>
                  Keep the pause
                </Button>
                <Button type="button" disabled={working} onClick={() => void run("cancel_pause")}>
                  {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Cancel pause
                </Button>
              </DialogFooter>
            </>
          ) : null}
          {dialog === "pause" && selectedPause ? (
            <>
              <DialogHeader>
                <DialogTitle>Pause this membership</DialogTitle>
                <DialogDescription>Choose one payment period to skip.</DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                {pauseOptions.map((option) => (
                  <button
                    key={option.periodOffset}
                    type="button"
                    className={`w-full rounded-lg border p-3 text-left text-sm transition ${
                      periodOffset === option.periodOffset
                        ? "border-teal-300 bg-teal-50 text-teal-900"
                        : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                    onClick={() => setPeriodOffset(option.periodOffset)}
                  >
                    <span className="block font-medium">
                      {option.periodOffset === 0 ? "The next payment period" : "The period after that"}
                    </span>
                    <span className="mt-1 block text-xs opacity-80">
                      {shortDate(option.intervalStart)} to {shortDate(option.intervalEnd)}
                    </span>
                  </button>
                ))}
              </div>
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                No payment is taken and no membership classes are given for that period. Classes already booked in that period with
                next-period credits are cancelled. Payments start again on {shortDate(selectedPause.intervalEnd)}.
              </p>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={working} onClick={() => setDialog(null)}>
                  Keep active
                </Button>
                <Button type="button" disabled={working} onClick={() => void run("pause")}>
                  {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Pause membership
                </Button>
              </DialogFooter>
            </>
          ) : null}
          {dialog === "retry_payment_now" && retry ? (
            <>
              <DialogHeader>
                <DialogTitle>Retry the payment now?</DialogTitle>
                <DialogDescription>
                  {retryAmount} is taken now from the member&apos;s saved card, instead of waiting for{" "}
                  {shortDate(retry.nextTryAt)}. This uses try {retry.triesUsed + 1} of {retry.maxTries}.
                </DialogDescription>
              </DialogHeader>
              <p className="text-xs text-gray-500">A renewal period can only be paid once, so this can never charge twice.</p>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={working} onClick={() => setDialog(null)}>
                  Wait for the automatic try
                </Button>
                <Button type="button" disabled={working} onClick={() => void run("retry_payment_now")}>
                  {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Retry {retryAmount} now
                </Button>
              </DialogFooter>
            </>
          ) : null}
          {dialog === "restart_renewal_now" && renewalSetup.kind === "needs_decision" ? (
            <>
              <DialogHeader>
                <DialogTitle>Restart this membership today?</DialogTitle>
                <DialogDescription>Renewal switches on and a fresh period starts today.</DialogDescription>
              </DialogHeader>
              <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700">
                <li>{restartAmount} is taken from the member&apos;s saved card within about 10 minutes.</li>
                <li>
                  {renewalSetup.credits ?? "The usual"} class{renewalSetup.credits === 1 ? "" : "es"},{" "}
                  {shortDate(renewalSetup.periodStart)} to {shortDate(renewalSetup.periodEnd)}.
                </li>
                <li>After that it renews as normal. Next payment: {shortDate(renewalSetup.periodEnd)}.</li>
              </ul>
              <p className="text-xs text-gray-500">
                Nothing is charged for the time since it ran out. If the card is declined, it is handled like any declined renewal.
              </p>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={working} onClick={() => setDialog(null)}>
                  Not now
                </Button>
                <Button type="button" disabled={working} onClick={() => void run("restart_renewal_now")}>
                  {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Restart and take {restartAmount}
                </Button>
              </DialogFooter>
            </>
          ) : null}
          {dialog === "let_membership_end" ? (
            <>
              <DialogHeader>
                <DialogTitle>Let this membership end?</DialogTitle>
                <DialogDescription>
                  Nothing more is charged and it closes by itself. The member can buy a membership again whenever they like.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={working} onClick={() => setDialog(null)}>
                  Not now
                </Button>
                <Button type="button" disabled={working} onClick={() => void run("let_membership_end")}>
                  {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Let it end
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

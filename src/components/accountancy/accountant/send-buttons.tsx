"use client"

import { useState } from "react"
import { Loader2, Mail, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { AccountantSendHistoryItem } from "@/lib/accountancy/accountant-settings"

// Sending by hand. "Send me a test" goes only to the signed-in owner, marked TEST, and never
// counts as sent. "Send to my accountant now" asks first and names every address it goes to; it
// only works while emailing the accountant is switched on.

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" })

export type SendMode = "test" | "now"

export function SendButtons(props: {
  months: Array<{ value: string; label: string }>
  testEmail: string | null
  /** Saved recipients for a real send: accountant addresses plus the owner when "copy to me" is on. */
  recipients: string[]
  isEnabled: boolean
  /** Sending uses what is saved, so unsaved changes must be saved first. */
  hasUnsavedChanges: boolean
  /** Another pack is being sent right now. */
  busy: boolean
  disabled: boolean
  sending: SendMode | null
  history: AccountantSendHistoryItem[]
  onSend: (mode: SendMode, month: string) => Promise<boolean>
}) {
  const [month, setMonth] = useState(props.months[0]?.value ?? "")
  const [confirmOpen, setConfirmOpen] = useState(false)
  const monthLabel = props.months.find((choice) => choice.value === month)?.label ?? month
  const blocked = props.disabled || props.hasUnsavedChanges || props.busy || props.sending !== null || !month
  const alreadySent = props.history.find((item) => item.month === month && item.status === "SENT" && item.trigger !== "test")

  const nowReason = !props.isEnabled
    ? "Switch on emailing your accountant (at the top) to send to them."
    : props.recipients.length === 0
      ? "Add your accountant's email address first."
      : null

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="accountant-send-month">Month</Label>
        <Select value={month} disabled={props.disabled || props.sending !== null} onValueChange={setMonth}>
          <SelectTrigger id="accountant-send-month" className="w-full sm:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {props.months.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button variant="outline" disabled={blocked || !props.testEmail} onClick={() => void props.onSend("test", month)}>
          {props.sending === "test" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
          Send me a test
        </Button>
        <Button disabled={blocked || nowReason !== null} onClick={() => setConfirmOpen(true)}>
          {props.sending === "now" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
          Send to my accountant now
        </Button>
      </div>

      <div className="space-y-1 text-xs">
        {props.hasUnsavedChanges ? <p className="text-amber-700">Save your changes first.</p> : null}
        {props.busy ? <p className="text-amber-700">An email is being sent right now. Try again in a minute.</p> : null}
        <p className="text-gray-500">
          {props.testEmail
            ? `The test goes only to you (${props.testEmail}) and is marked TEST. Your accountant gets nothing.`
            : "Your login has no email address, so a test can't be sent."}
        </p>
        {nowReason ? <p className="text-gray-500">{nowReason}</p> : null}
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send {monthLabel} to your accountant now?</DialogTitle>
            <DialogDescription>It goes straight away to:</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm font-medium text-gray-900">
            {props.recipients.map((email) => (
              <li key={email} className="break-all">
                {email}
              </li>
            ))}
          </ul>
          {alreadySent ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {monthLabel} was already sent on {WHEN.format(new Date(alreadySent.at))}. This sends it again.
            </p>
          ) : null}
          <p className="text-sm text-gray-600">The monthly email won&apos;t send {monthLabel} again after this.</p>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={props.sending !== null}
              onClick={async () => {
                if (await props.onSend("now", month)) setConfirmOpen(false)
              }}
            >
              {props.sending === "now" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Send it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

"use client"

import { useState } from "react"
import { CheckCircle2, Loader2, PauseCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ordinalDay } from "@/lib/accountancy/accountant-settings"

// The big On / Off box at the top of the Accountant tab. Switching on asks first and names every
// address; switching off is immediate.

export function SendingStatus(props: {
  isEnabled: boolean
  /** Saved accountant addresses plus the owner when "Send a copy to me" is on. */
  recipients: string[]
  hasSavedEmails: boolean
  sendDay: number
  nextSendText: string
  nextSendTextIfOn: string
  hasUnsavedChanges: boolean
  disabled: boolean
  switching: boolean
  onSwitch: (isEnabled: boolean) => Promise<boolean>
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const blockedReason = !props.hasSavedEmails
    ? "Add your accountant's email address below and save it first."
    : props.hasUnsavedChanges
      ? "Save your changes first."
      : null

  if (props.isEnabled) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-emerald-900">Emailing your accountant: On</p>
            <p className="text-sm text-emerald-900">{props.nextSendText}</p>
            <p className="break-words text-xs text-emerald-800">
              On the {ordinalDay(props.sendDay)} of each month, to {props.recipients.join(", ")}
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          className="shrink-0 bg-white"
          disabled={props.disabled || props.switching}
          onClick={() => void props.onSwitch(false)}
        >
          {props.switching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Switch off
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <PauseCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div className="min-w-0 space-y-0.5">
          <p className="font-semibold text-amber-900">Emailing your accountant: Off</p>
          <p className="text-sm text-amber-900">Nothing is sent to your accountant while this is off. You can still send yourself a test.</p>
          {blockedReason ? <p className="text-xs text-amber-800">{blockedReason}</p> : null}
        </div>
      </div>
      <Button className="shrink-0" disabled={props.disabled || props.switching || blockedReason !== null} onClick={() => setConfirmOpen(true)}>
        Switch on
      </Button>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start emailing your accountant?</DialogTitle>
            <DialogDescription>
              On the {ordinalDay(props.sendDay)} of each month we email last month&apos;s pack to:
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm font-medium text-gray-900">
            {props.recipients.map((email) => (
              <li key={email} className="break-all">
                {email}
              </li>
            ))}
          </ul>
          <p className="text-sm text-gray-700">{props.nextSendTextIfOn}</p>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={props.switching}
              onClick={async () => {
                if (await props.onSwitch(true)) setConfirmOpen(false)
              }}
            >
              {props.switching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Switch on
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

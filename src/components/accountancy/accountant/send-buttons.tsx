"use client"

import { useState } from "react"
import { Loader2, Mail, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

// "Send me a test" (owner only, marked TEST, does not count as sent) and "Send last month's pack
// now" (asks first, naming every address it goes to).

export function SendButtons(props: {
  lastMonthLabel: string
  ownerEmail: string | null
  /** Saved recipients for a real send: accountant addresses plus the owner when "copy to me" is on. */
  recipients: string[]
  /** Unsaved changes: sending uses what is saved, so ask the owner to save first. */
  hasUnsavedChanges: boolean
  disabled: boolean
  sending: "test" | "now" | null
  onSend: (mode: "test" | "now") => Promise<boolean>
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const blocked = props.disabled || props.hasUnsavedChanges || props.sending !== null

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="outline" disabled={blocked || !props.ownerEmail} onClick={() => void props.onSend("test")}>
          {props.sending === "test" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
          Send me a test
        </Button>
        <Button disabled={blocked || props.recipients.length === 0} onClick={() => setConfirmOpen(true)}>
          {props.sending === "now" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
          Send last month&apos;s pack now
        </Button>
      </div>
      {props.hasUnsavedChanges ? <p className="text-xs text-amber-700">Save your changes first.</p> : null}
      {props.ownerEmail ? (
        <p className="text-xs text-gray-500">The test goes only to you ({props.ownerEmail}) and is marked TEST. Your accountant gets nothing.</p>
      ) : null}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send {props.lastMonthLabel}&apos;s pack now?</DialogTitle>
            <DialogDescription>It goes straight away to:</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm font-medium text-gray-900">
            {props.recipients.map((email) => (
              <li key={email} className="break-all">
                {email}
              </li>
            ))}
          </ul>
          <p className="text-sm text-gray-600">The monthly email won&apos;t send {props.lastMonthLabel} again after this.</p>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={props.sending !== null}
              onClick={async () => {
                const sent = await props.onSend("now")
                if (sent) setConfirmOpen(false)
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

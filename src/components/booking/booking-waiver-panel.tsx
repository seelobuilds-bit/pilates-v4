"use client"

import type React from "react"
import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"

export type PublicBookingWaiver = {
  templateId: string
  title: string
  description: string | null
  content: string | null
  versionHash: string
}

// The typed name is gone (Charlie, 26 Sep): the server signs agreements with the account name.
export type BookingWaiverAgreement = { accepted: boolean; signatureName?: string }

export function isBookingWaiverAgreementComplete(agreement: BookingWaiverAgreement) {
  return agreement.accepted
}

export function bookingWaiverAcceptancePayload(waiver: PublicBookingWaiver, agreement: BookingWaiverAgreement) {
  return {
    accepted: agreement.accepted,
    templateId: waiver.templateId,
    versionHash: waiver.versionHash,
  }
}

// "Terms and waiver" (switch booking.waiver): one tick box, "I agree to the Terms & Conditions and
// Waiver". The underlined words open the studio's full wording. Used at sign-up, before a first
// booking and in the events booking box.
export function BookingWaiverPanel({
  waiver,
  agreement,
  onChange,
  idPrefix,
  accentTextStyle,
  footer,
}: {
  waiver: PublicBookingWaiver
  agreement: BookingWaiverAgreement
  onChange: (next: BookingWaiverAgreement) => void
  idPrefix: string
  accentTextStyle?: React.CSSProperties
  footer?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  // Inside a studio's website the booking box is as tall as its content, so a pop-up would open
  // off screen; there the wording opens right under the tick box instead.
  const [embedded] = useState(() => typeof window !== "undefined" && window.parent !== window)
  const wording = (
    <div className="whitespace-pre-wrap text-sm leading-relaxed text-gray-700">
      {waiver.content || "Please ask the studio for the full wording before you agree."}
    </div>
  )
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 text-sm text-gray-800">
        <input
          id={`${idPrefix}-waiver-accept`}
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0"
          checked={agreement.accepted}
          onChange={(event) => onChange({ ...agreement, accepted: event.target.checked })}
        />
        <span>
          <label htmlFor={`${idPrefix}-waiver-accept`}>I agree to the </label>
          <button
            type="button"
            className="font-semibold underline underline-offset-2"
            style={accentTextStyle}
            onClick={() => setOpen(true)}
          >
            Terms &amp; Conditions and Waiver
          </button>
        </span>
      </div>
      {embedded && open ? (
        <div role="dialog" aria-label={waiver.title} className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
          <p className="font-semibold text-gray-900">{waiver.title}</p>
          {waiver.description ? <p className="text-sm text-gray-500">{waiver.description}</p> : null}
          {wording}
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
      ) : null}
      {footer}
      <Dialog open={open && !embedded} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{waiver.title}</DialogTitle>
            {waiver.description ? <DialogDescription>{waiver.description}</DialogDescription> : null}
          </DialogHeader>
          {wording}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

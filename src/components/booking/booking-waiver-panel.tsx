"use client"

import type React from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { FileSignature } from "lucide-react"

export type PublicBookingWaiver = {
  templateId: string
  title: string
  description: string | null
  content: string | null
  versionHash: string
}

export type BookingWaiverAgreement = { accepted: boolean; signatureName: string }

export function isBookingWaiverAgreementComplete(agreement: BookingWaiverAgreement) {
  return agreement.accepted && agreement.signatureName.replace(/\s+/g, " ").trim().length >= 2
}

export function bookingWaiverAcceptancePayload(waiver: PublicBookingWaiver, agreement: BookingWaiverAgreement) {
  return {
    accepted: agreement.accepted,
    templateId: waiver.templateId,
    versionHash: waiver.versionHash,
    signatureName: agreement.signatureName,
  }
}

// "Terms and waiver" (switch booking.waiver): the studio's own waiver, a tick box and the
// customer's typed name. Used in the sign-up form and, when needed, before a first booking.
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
  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-3">
      <div className="flex items-center gap-2">
        <FileSignature className="h-4 w-4 shrink-0" style={accentTextStyle} />
        <p className="text-sm font-semibold text-gray-900">{waiver.title}</p>
      </div>
      {waiver.description ? <p className="text-xs text-gray-500">{waiver.description}</p> : null}
      <div
        className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md border border-gray-100 bg-gray-50 p-3 text-xs leading-relaxed text-gray-700"
        tabIndex={0}
        aria-label={`${waiver.title} wording`}
      >
        {waiver.content || "Please ask the studio for the full wording before you agree."}
      </div>
      <label htmlFor={`${idPrefix}-waiver-accept`} className="flex items-start gap-2 text-sm text-gray-800">
        <input
          id={`${idPrefix}-waiver-accept`}
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0"
          checked={agreement.accepted}
          onChange={(event) => onChange({ ...agreement, accepted: event.target.checked })}
        />
        <span>I have read and agree</span>
      </label>
      <div>
        <Label htmlFor={`${idPrefix}-waiver-name`}>Type your full name</Label>
        <Input
          id={`${idPrefix}-waiver-name`}
          value={agreement.signatureName}
          maxLength={120}
          autoComplete="name"
          onChange={(event) => onChange({ ...agreement, signatureName: event.target.value })}
        />
      </div>
      {footer}
    </div>
  )
}
